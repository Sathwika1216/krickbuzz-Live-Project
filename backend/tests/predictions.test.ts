import crypto from 'crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { AppError } from '../src/middleware/errorHandler';
import { AuthService } from '../src/modules/auth/auth.service';
import { AuthRepository, CreateUserInput, UserRecord } from '../src/modules/auth/auth.types';
import { MatchService } from '../src/modules/matches/matches.service';
import {
  BallDraft,
  BallRecord,
  MatchRecord,
  MatchRepository,
  PersistedBallResult,
} from '../src/modules/matches/matches.types';
import { buildLeaderboardFromRows } from '../src/modules/predictions/predictions.repository';
import {
  ADJACENT_BUCKET_POINTS,
  EXACT_MATCH_POINTS,
  WRONG_BUCKET_POINTS,
  getBucketForRuns,
  scorePrediction,
} from '../src/modules/predictions/predictions.scoring';
import { PredictionsService } from '../src/modules/predictions/predictions.service';
import {
  BucketValue,
  CreatePredictionParams,
  FinalizeOverResult,
  LeaderboardEntry,
  PredictionRecord,
  PredictionsRepository,
} from '../src/modules/predictions/predictions.types';

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-at-least-32-chars-long';

class InMemoryAuthRepository implements AuthRepository {
  public readonly users = new Map<string, UserRecord>();
  async findByEmail(email: string) {
    for (const u of this.users.values()) if (u.email === email) return u;
    return null;
  }
  async findById(id: string) {
    return this.users.get(id) ?? null;
  }
  async createUser(input: CreateUserInput) {
    const rec: UserRecord = { id: crypto.randomUUID(), ...input, createdAt: new Date() };
    this.users.set(rec.id, rec);
    return rec;
  }
}

class InMemoryMatchRepository implements MatchRepository {
  public readonly matches = new Map<string, MatchRecord>();
  public readonly balls = new Map<string, BallRecord[]>();
  private locks = new Map<string, Promise<void>>();

  seedMatch(match: MatchRecord) {
    this.matches.set(match.id, { ...match });
    this.balls.set(match.id, []);
  }
  setMatchState(matchId: string, updates: Partial<MatchRecord>) {
    const match = this.matches.get(matchId);
    if (match) this.matches.set(matchId, { ...match, ...updates });
  }

  async withMatchLock<T>(matchId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(matchId) ?? Promise.resolve();
    let release!: () => void;
    const nextLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(matchId, previous.then(() => nextLock));
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async listMatches() {
    return Array.from(this.matches.values());
  }
  async findMatchById(id: string) {
    return this.matches.get(id) ?? null;
  }
  async getBallsSince(matchId: string, sinceSeq: number) {
    return (this.balls.get(matchId) ?? [])
      .filter((b) => b.seq > sinceSeq)
      .sort((a, b) => a.seq - b.seq);
  }
  async getCycleBalls(matchId: string, cycleNumber: number) {
    return (this.balls.get(matchId) ?? [])
      .filter((b) => b.cycleNumber === cycleNumber)
      .sort((a, b) => a.seq - b.seq);
  }
  async appendBallAtomic(
    matchId: string,
    buildDraft: (match: MatchRecord, currentCycleBalls: BallRecord[]) => {
      draft: BallDraft;
      nextStatus: MatchRecord['status'];
      nextCurrentInnings: number;
      nextCycleNumber: number;
      overCompleted: boolean;
      inningsCompleted: boolean;
      cycleStarted: boolean;
    }
  ): Promise<PersistedBallResult> {
    return this.withMatchLock(matchId, async () => {
      const match = this.matches.get(matchId)!;
      const lockedMatch: MatchRecord = { ...match, lastSeq: match.lastSeq + 1, updatedAt: new Date() };
      const allBalls = this.balls.get(matchId) ?? [];
      const cycleBalls = allBalls.filter((b) => b.cycleNumber === lockedMatch.cycleNumber);
      const decision = buildDraft(lockedMatch, cycleBalls);
      const ball: BallRecord = {
        id: crypto.randomUUID(),
        matchId,
        seq: lockedMatch.lastSeq,
        ...decision.draft,
        createdAt: new Date(),
      };
      const updatedMatch: MatchRecord = {
        ...lockedMatch,
        status: decision.nextStatus,
        currentInnings: decision.nextCurrentInnings,
        cycleNumber: decision.nextCycleNumber,
      };
      this.balls.set(matchId, [...allBalls, ball]);
      this.matches.set(matchId, updatedMatch);
      return {
        ball,
        match: updatedMatch,
        overCompleted: decision.overCompleted,
        inningsCompleted: decision.inningsCompleted,
        cycleStarted: decision.cycleStarted,
      };
    });
  }
}

class InMemoryPredictionsRepository implements PredictionsRepository {
  private readonly predictions = new Map<string, PredictionRecord>();
  private txLock: Promise<void> = Promise.resolve();
  public beforeCreate?: () => Promise<void>;

  constructor(
    private readonly matchRepo: InMemoryMatchRepository,
    private readonly authRepo: InMemoryAuthRepository
  ) {}

  private uniqueKey(p: { userId: string; matchId: string; cycleNumber: number; innings: number; overNumber: number }) {
    return `${p.userId}:${p.matchId}:${p.cycleNumber}:${p.innings}:${p.overNumber}`;
  }

  private async withTx<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.txLock;
    let release!: () => void;
    this.txLock = prev.then(() => new Promise<void>((r) => (release = r)));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async createLockedPrediction(params: CreatePredictionParams): Promise<PredictionRecord> {
    return this.withTx(() => this.matchRepo.withMatchLock(params.matchId, async () => {
      const match = this.matchRepo.matches.get(params.matchId);
      if (!match) throw new AppError(404, 'Match not found', 'MATCH_NOT_FOUND');
      if (params.overNumber > match.oversPerInnings) {
        throw new AppError(400, 'Invalid over number', 'INVALID_OVER');
      }
      if (match.status === 'completed') {
        throw new AppError(409, 'Match has already completed', 'MATCH_COMPLETED');
      }

      const nextInnings = match.status === 'innings_break'
        ? match.currentInnings + 1
        : match.currentInnings;
      const nextOver = (this.matchRepo.balls.get(params.matchId) ?? [])
        .filter((ball) => ball.cycleNumber === match.cycleNumber && ball.innings === nextInnings)
        .reduce((highest, ball) => Math.max(highest, ball.overNumber), 0) + 1;
      if (
        params.innings < nextInnings ||
        (params.innings === nextInnings && params.overNumber < nextOver)
      ) {
        throw new AppError(409, 'Over has already started', 'OVER_LOCKED');
      }
      if (params.innings !== nextInnings || params.overNumber !== nextOver) {
        throw new AppError(409, 'Prediction must be for the next over', 'NOT_NEXT_OVER');
      }

      await this.beforeCreate?.();
      const key = this.uniqueKey({
        userId: params.userId,
        matchId: params.matchId,
        cycleNumber: match.cycleNumber,
        innings: params.innings,
        overNumber: params.overNumber,
      });
      if (this.predictions.has(key)) {
        throw new AppError(409, 'Duplicate prediction', 'DUPLICATE_PREDICTION');
      }

      const rec: PredictionRecord = {
        id: crypto.randomUUID(),
        userId: params.userId,
        matchId: params.matchId,
        cycleNumber: match.cycleNumber,
        innings: params.innings,
        overNumber: params.overNumber,
        bucket: params.bucket,
        points: null,
        actualRuns: null,
        scoredAt: null,
        createdAt: new Date(),
      };
      this.predictions.set(key, rec);
      return rec;
    }));
  }

  async finalizeOverPredictions(
    matchId: string,
    cycleNumber: number,
    innings: number,
    overNumber: number,
    scoreFn: (bucket: BucketValue, actualRuns: number) => number
  ): Promise<FinalizeOverResult | null> {
    return this.withTx(async () => {
      const unscored = Array.from(this.predictions.values()).filter(
        (p) =>
          p.matchId === matchId &&
          p.cycleNumber === cycleNumber &&
          p.innings === innings &&
          p.overNumber === overNumber &&
          p.points === null
      );
      if (unscored.length === 0) return null;

      const actualRuns = (this.matchRepo.balls.get(matchId) ?? [])
        .filter((b) => b.cycleNumber === cycleNumber && b.innings === innings && b.overNumber === overNumber)
        .reduce((sum, b) => sum + b.runs, 0);
      const now = new Date();
      for (const pred of unscored) {
        pred.points = scoreFn(pred.bucket, actualRuns);
        pred.actualRuns = actualRuns;
        pred.scoredAt = now;
      }

      return {
        matchId,
        cycleNumber,
        innings,
        overNumber,
        actualRuns,
        actualBucket: getBucketForRuns(actualRuns),
        scoredCount: unscored.length,
      };
    });
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const agg = new Map<
      string,
      { userId: string; name: string; totalPoints: number; correctPredictions: number; totalPredictions: number }
    >();
    for (const pred of this.predictions.values()) {
      if (pred.matchId !== matchId || pred.points === null) continue;
      const user = this.authRepo.users.get(pred.userId);
      let entry = agg.get(pred.userId);
      if (!entry) {
        entry = {
          userId: pred.userId,
          name: user?.name ?? 'Unknown',
          totalPoints: 0,
          correctPredictions: 0,
          totalPredictions: 0,
        };
        agg.set(pred.userId, entry);
      }
      entry.totalPoints += pred.points;
      entry.totalPredictions += 1;
      if (pred.points === EXACT_MATCH_POINTS) entry.correctPredictions += 1;
    }
    return buildLeaderboardFromRows(Array.from(agg.values()));
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    return Array.from(this.predictions.values()).filter(
      (p) => p.matchId === matchId && p.userId === userId
    );
  }
}

describe('Predictions and Leaderboard (M5)', () => {
  let authRepo: InMemoryAuthRepository;
  let authService: AuthService;
  let matchRepo: InMemoryMatchRepository;
  let matchService: MatchService;
  let predictionsRepo: InMemoryPredictionsRepository;
  let predictionsService: PredictionsService;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    authRepo = new InMemoryAuthRepository();
    authService = new AuthService(authRepo, {
      saltRounds: 4,
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
    });
    matchRepo = new InMemoryMatchRepository();
    matchRepo.seedMatch({
      id: 'demo',
      name: 'Krikbuzz Live Demo T20',
      homeTeam: 'India',
      awayTeam: 'Australia',
      status: 'live',
      currentInnings: 1,
      oversPerInnings: 5,
      lastSeq: 0,
      cycleNumber: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    matchService = new MatchService(matchRepo);
    predictionsRepo = new InMemoryPredictionsRepository(matchRepo, authRepo);
    predictionsService = new PredictionsService(predictionsRepo, matchService);
    predictionsService.attachToMatchService();
    app = createApp({ authService, matchService, predictionsService });
  });

  it('scores exact (10), adjacent (3), and non-adjacent (0) prediction buckets correctly', () => {
    expect(getBucketForRuns(0)).toBe('0-5');
    expect(getBucketForRuns(5)).toBe('0-5');
    expect(getBucketForRuns(6)).toBe('6-10');
    expect(getBucketForRuns(10)).toBe('6-10');
    expect(getBucketForRuns(11)).toBe('11+');
    expect(getBucketForRuns(24)).toBe('11+');

    expect(scorePrediction('0-5', 4)).toBe(EXACT_MATCH_POINTS);
    expect(scorePrediction('6-10', 8)).toBe(EXACT_MATCH_POINTS);
    expect(scorePrediction('11+', 15)).toBe(EXACT_MATCH_POINTS);

    expect(scorePrediction('0-5', 7)).toBe(ADJACENT_BUCKET_POINTS);
    expect(scorePrediction('6-10', 3)).toBe(ADJACENT_BUCKET_POINTS);
    expect(scorePrediction('6-10', 12)).toBe(ADJACENT_BUCKET_POINTS);
    expect(scorePrediction('11+', 9)).toBe(ADJACENT_BUCKET_POINTS);

    expect(scorePrediction('0-5', 14)).toBe(WRONG_BUCKET_POINTS);
    expect(scorePrediction('11+', 2)).toBe(WRONG_BUCKET_POINTS);
  });

  it('requires authentication and validates prediction buckets', async () => {
    expect(
      (await request(app).post('/api/matches/demo/predictions').send({ innings: 1, over: 1, bucket: '6-10' }))
        .status
    ).toBe(401);

    const signup = await request(app).post('/api/auth/signup').send({
      email: 'a@example.com',
      password: 'password123',
      name: 'Alice',
    });
    const token = signup.body.token as string;

    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '20+' });
    expect(badBucket.status).toBe(400);
  });

  it('prevents duplicate predictions including simultaneous submissions', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'a@example.com',
      password: 'password123',
      name: 'Alice',
    });
    const token = signup.body.token as string;

    const responses = await Promise.all([
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${token}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${token}`)
        .send({ innings: 1, over: 1, bucket: '11+' }),
    ]);

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('accepts only the next over and opens over 1 of the innings break', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'next-over@example.com',
      password: 'password123',
      name: 'Next Over Fan',
    });
    const token = signup.body.token as string;

    const futureOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(futureOver.status).toBe(409);
    expect(futureOver.body.code).toBe('NOT_NEXT_OVER');

    matchRepo.setMatchState('demo', { status: 'innings_break' });
    const nextInnings = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 2, over: 1, bucket: '0-5' });
    expect(nextInnings.status).toBe(201);

    const laterOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 2, over: 2, bucket: '11+' });
    expect(laterOver.status).toBe(409);
    expect(laterOver.body.code).toBe('NOT_NEXT_OVER');
  });

  it('serializes a prediction submission against the first ball insert', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'race@example.com',
      password: 'password123',
      name: 'Race Fan',
    });
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    let signalEnteredCreate!: () => void;
    const enteredCreate = new Promise<void>((resolve) => {
      signalEnteredCreate = resolve;
    });
    predictionsRepo.beforeCreate = async () => {
      signalEnteredCreate();
      await createGate;
    };

    const submission = predictionsService.submitPrediction({
      userId: signup.body.user.id as string,
      matchId: 'demo',
      innings: 1,
      over: 1,
      bucket: '6-10',
    });
    await enteredCreate;

    let ballFinished = false;
    const delivery = matchService.recordSimulatedDelivery('demo', {
      runs: 1,
      batsmanRuns: 1,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    }).then((result) => {
      ballFinished = true;
      return result;
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ballFinished).toBe(false);

    releaseCreate();
    const [prediction, ball] = await Promise.all([submission, delivery]);
    expect(prediction.overNumber).toBe(1);
    expect(ball.ball.seq).toBe(1);
  });

  it('locks predictions immediately once the over starts and rejects late submissions', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'late@example.com',
      password: 'password123',
      name: 'Late Fan',
    });
    const token = signup.body.token as string;

    // Bowl first ball of over 1
    await matchService.recordSimulatedDelivery('demo', {
      runs: 1,
      batsmanRuns: 1,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    });

    // Over 1 is now locked -> 409
    const late = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('OVER_LOCKED');

    // Over 2 has not started yet -> allowed
    const nextOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    expect(nextOver.status).toBe(201);
  });

  it('automatically scores predictions when over completes, broadcasts leaderboard event, and handles tie ranks', async () => {
    const [alice, bob, carol] = await Promise.all([
      request(app).post('/api/auth/signup').send({ email: 'alice@ex.com', password: 'password123', name: 'Alice' }),
      request(app).post('/api/auth/signup').send({ email: 'bob@ex.com', password: 'password123', name: 'Bob' }),
      request(app).post('/api/auth/signup').send({ email: 'carol@ex.com', password: 'password123', name: 'Carol' }),
    ]);

    // Over 1 predictions: Alice='6-10' (exact), Bob='0-5' (adjacent), Carol='11+' (adjacent)
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${alice.body.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${bob.body.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${carol.body.token}`)
      .send({ innings: 1, over: 1, bucket: '11+' });

    const emitted: Array<{ matchId: string; scoredCount: number; actualRuns: number }> = [];
    predictionsService.onLeaderboardUpdated((matchId, payload) => {
      emitted.push({
        matchId,
        scoredCount: payload.finalized.scoredCount,
        actualRuns: payload.finalized.actualRuns,
      });
    });

    // Simulate 6 legal deliveries totalling 8 runs (bucket '6-10')
    const deliveries = [1, 2, 0, 4, 0, 1];
    for (const runs of deliveries) {
      await matchService.recordSimulatedDelivery('demo', {
        runs,
        batsmanRuns: runs,
        extras: 0,
        extraType: null,
        isLegal: true,
        isWicket: false,
        wicketType: null,
      });
    }

    // Re-running finalizeOver must be idempotent (no double scoring)
    const secondRun = await predictionsService.finalizeOver('demo', 1, 1, 1);
    expect(secondRun).toBeNull();

    expect(emitted).toEqual([{ matchId: 'demo', scoredCount: 3, actualRuns: 8 }]);

    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toEqual([
      { rank: 1, userId: alice.body.user.id, name: 'Alice', totalPoints: 10, correctPredictions: 1, totalPredictions: 1 },
      { rank: 2, userId: bob.body.user.id, name: 'Bob', totalPoints: 3, correctPredictions: 0, totalPredictions: 1 },
      { rank: 2, userId: carol.body.user.id, name: 'Carol', totalPoints: 3, correctPredictions: 0, totalPredictions: 1 },
    ]);

    // Check /predictions/me reflects scored result
    const myRes = await request(app)
      .get('/api/matches/demo/predictions/me')
      .set('Authorization', `Bearer ${alice.body.token}`);
    expect(myRes.status).toBe(200);
    expect(myRes.body.predictions[0]).toMatchObject({
      innings: 1,
      overNumber: 1,
      bucket: '6-10',
      points: 10,
      actualRuns: 8,
    });
  });
});
