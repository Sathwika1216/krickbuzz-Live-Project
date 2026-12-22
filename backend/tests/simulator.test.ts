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
import { assertValidDelivery } from '../src/modules/scoring/scoring.engine';
import {
  OUTCOME_WEIGHTS,
  TOTAL_OUTCOME_WEIGHT,
  generateOutcome,
} from '../src/modules/simulator/outcomes';
import { SimulatorService } from '../src/modules/simulator/simulator.service';

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-at-least-32-chars-long';

class InMemoryAuthRepository implements AuthRepository {
  private readonly users = new Map<string, UserRecord>();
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
  private readonly matches = new Map<string, MatchRecord>();
  private readonly balls = new Map<string, BallRecord[]>();
  private locks = new Map<string, Promise<void>>();

  seedMatch(match: MatchRecord) {
    this.matches.set(match.id, { ...match });
    this.balls.set(match.id, []);
  }

  async listMatches(): Promise<MatchRecord[]> {
    return Array.from(this.matches.values()).map((m) => ({ ...m }));
  }

  async findMatchById(id: string): Promise<MatchRecord | null> {
    const found = this.matches.get(id);
    return found ? { ...found } : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    return (this.balls.get(matchId) ?? [])
      .filter((b) => b.seq > sinceSeq)
      .sort((a, b) => a.seq - b.seq);
  }

  async getCycleBalls(matchId: string, cycleNumber: number): Promise<BallRecord[]> {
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
    // Serialize per match to simulate PostgreSQL row-level locking on Match.lastSeq.
    const previousLock = this.locks.get(matchId) ?? Promise.resolve();
    let release!: () => void;
    const nextLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(matchId, previousLock.then(() => nextLock));

    await previousLock;
    try {
      const match = this.matches.get(matchId);
      if (!match) {
        throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
      }

      const lockedMatch: MatchRecord = {
        ...match,
        lastSeq: match.lastSeq + 1,
        updatedAt: new Date(),
      };
      const allBalls = this.balls.get(matchId) ?? [];
      const currentCycleBalls = allBalls
        .filter((b) => b.cycleNumber === lockedMatch.cycleNumber)
        .sort((a, b) => a.seq - b.seq);

      const decision = buildDraft(lockedMatch, currentCycleBalls);

      const persistedBall: BallRecord = {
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

      this.balls.set(matchId, [...allBalls, persistedBall]);
      this.matches.set(matchId, updatedMatch);

      return {
        ball: persistedBall,
        match: updatedMatch,
        overCompleted: decision.overCompleted,
        inningsCompleted: decision.inningsCompleted,
        cycleStarted: decision.cycleStarted,
      };
    } finally {
      release();
    }
  }
}

describe('Ball Simulator and Matches API (M2 & M4)', () => {
  let authRepo: InMemoryAuthRepository;
  let authService: AuthService;
  let matchRepo: InMemoryMatchRepository;
  let matchService: MatchService;
  let simulatorService: SimulatorService;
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
      oversPerInnings: 1, // compact 1-over innings for fast transition/loop tests
      lastSeq: 0,
      cycleNumber: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    matchService = new MatchService(matchRepo);
    simulatorService = new SimulatorService(matchService, {
      defaultIntervalMs: 100,
    });
    app = createApp({ authService, matchService, simulatorService });
  });

  it('weighted outcome distribution sums to 100 and yields valid cricket deliveries', () => {
    expect(TOTAL_OUTCOME_WEIGHT).toBe(100);
    expect(OUTCOME_WEIGHTS.length).toBeGreaterThanOrEqual(10);

    const seen = new Set<string>();
    let step = 0;
    const rng = () => {
      step = (step + 0.017) % 1;
      return step;
    };

    for (let i = 0; i < 300; i += 1) {
      const outcome = generateOutcome(rng);
      assertValidDelivery(outcome);
      if (outcome.isWicket) seen.add('wicket');
      else if (outcome.extraType) seen.add(outcome.extraType);
      else seen.add(String(outcome.runs));
    }

    for (const expected of ['0', '1', '2', '3', '4', '6', 'wide', 'no_ball', 'wicket']) {
      expect(seen.has(expected)).toBe(true);
    }
  });

  it('allocates strictly increasing seq numbers under concurrent delivery writes and notifies after commit', async () => {
    const listenerSawPersisted: boolean[] = [];
    const listenerSeqs: number[] = [];

    matchService.onBallPersisted(async (result) => {
      const stored = await matchRepo.getBallsSince('demo', result.ball.seq - 1);
      listenerSawPersisted.push(stored.some((b) => b.seq === result.ball.seq));
      listenerSeqs.push(result.ball.seq);
    });

    const single = {
      runs: 1,
      batsmanRuns: 1,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };

    const results = await Promise.all(
      Array.from({ length: 25 }, () => matchService.recordSimulatedDelivery('demo', single))
    );

    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(listenerSawPersisted.every(Boolean)).toBe(true);
    expect(listenerSeqs).toHaveLength(25);
  });

  it('handles innings change and infinite demo looping without resetting seq', async () => {
    const oneRun = {
      runs: 1,
      batsmanRuns: 1,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
    const fourRuns = {
      runs: 4,
      batsmanRuns: 4,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };

    // 6 balls in innings 1 -> innings 1 completes (6 runs, target = 7)
    for (let i = 0; i < 6; i += 1) {
      const res = await matchService.recordSimulatedDelivery('demo', oneRun);
      if (i === 5) {
        expect(res.overCompleted).toBe(true);
        expect(res.inningsCompleted).toBe(true);
        expect(res.match.status).toBe('innings_break');
      }
    }

    // Ball 7 starts innings 2 (4 runs); ball 8 chases target (8 >= 7) -> innings 2 completes
    const inn2b1 = await matchService.recordSimulatedDelivery('demo', fourRuns);
    expect(inn2b1.ball.seq).toBe(7);
    expect(inn2b1.ball.innings).toBe(2);
    expect(inn2b1.ball.cycleNumber).toBe(1);
    expect(inn2b1.inningsCompleted).toBe(false);

    const inn2b2 = await matchService.recordSimulatedDelivery('demo', fourRuns);
    expect(inn2b2.ball.seq).toBe(8);
    expect(inn2b2.ball.innings).toBe(2);
    expect(inn2b2.inningsCompleted).toBe(true);

    // Ball 9 starts cycle 2, innings 1, while seq strictly continues at 9!
    const cycle2b1 = await matchService.recordSimulatedDelivery('demo', oneRun);
    expect(cycle2b1.ball.seq).toBe(9);
    expect(cycle2b1.ball.cycleNumber).toBe(2);
    expect(cycle2b1.cycleStarted).toBe(true);
    expect(cycle2b1.ball.innings).toBe(1);
    expect(cycle2b1.ball.overNumber).toBe(1);
    expect(cycle2b1.ball.ballNumber).toBe(1);

    const scoreboard = await matchService.getScoreboard('demo');
    expect(scoreboard.cycleNumber).toBe(2);
    expect(scoreboard.lastSeq).toBe(9);
    expect(scoreboard.totalRuns).toBe(1);
    expect(scoreboard.overs).toBe('0.1');
  });

  it('prevents duplicate simulator loops on repeated start requests', async () => {
    const first = simulatorService.start('demo', 80);
    const second = simulatorService.start('demo', 80);

    expect(first.started).toBe(true);
    expect(first.status).toBe('started');
    expect(second.started).toBe(false);
    expect(second.status).toBe('already_running');

    await new Promise((r) => setTimeout(r, 220));
    simulatorService.stop('demo');

    const status = simulatorService.getStatus('demo');
    expect(status.running).toBe(false);
    expect(status.ballsEmitted).toBeGreaterThanOrEqual(2);
    expect(status.ballsEmitted).toBeLessThanOrEqual(4);
  });

  it('enforces REST contracts and admin RBAC for /api/matches endpoints', async () => {
    // Public matches list
    const listRes = await request(app).get('/api/matches');
    expect(listRes.status).toBe(200);
    expect(listRes.body.matches).toHaveLength(1);
    expect(listRes.body.matches[0].id).toBe('demo');

    // Create fan and admin accounts
    const fanSignup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan',
    });
    const fanToken = fanSignup.body.token as string;

    const adminHash = await authService.hashPassword('adminpassword123');
    const admin = await authRepo.createUser({
      email: 'admin@krikbuzz.live',
      name: 'Admin',
      passwordHash: adminHash,
      role: 'admin',
    });
    const adminToken = authService.signToken({
      id: admin.id,
      email: admin.email,
      name: admin.name,
      role: admin.role,
    });

    // POST /api/matches/demo/simulate RBAC
    expect((await request(app).post('/api/matches/demo/simulate')).status).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${fanToken}`)
      ).status
    ).toBe(403);

    // Unknown match -> 404
    expect(
      (
        await request(app)
          .post('/api/matches/missing/simulate')
          .set('Authorization', `Bearer ${adminToken}`)
      ).status
    ).toBe(404);

    // Admin steps 3 deliveries
    for (let i = 1; i <= 3; i += 1) {
      const stepRes = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'step' });
      expect(stepRes.status).toBe(201);
      expect(stepRes.body.ball.seq).toBe(i);
    }

    // Admin start is idempotent
    const start1 = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 2500 });
    expect(start1.status).toBe(200);
    expect(start1.body.status).toBe('started');

    const start2 = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(start2.status).toBe(200);
    expect(start2.body.status).toBe('already_running');

    simulatorService.stop('demo');

    // GET /api/matches/demo/balls?since=<seq>
    const since1 = await request(app).get('/api/matches/demo/balls?since=1');
    expect(since1.status).toBe(200);
    expect(since1.body.balls.map((b: BallRecord) => b.seq)).toEqual([2, 3]);

    const badSince = await request(app).get('/api/matches/demo/balls?since=-5');
    expect(badSince.status).toBe(400);

    const missingMatchBalls = await request(app).get('/api/matches/nope/balls?since=0');
    expect(missingMatchBalls.status).toBe(404);
  });
});
