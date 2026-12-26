import crypto from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import WebSocket from 'ws';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { AppError } from '../src/middleware/errorHandler';
import { AiClient } from '../src/modules/ai/ai.client';
import { AskMatchService } from '../src/modules/ai/ask.service';
import {
  CommentaryBroadcastPayload,
  CommentaryRecord,
  CommentaryRepository,
} from '../src/modules/ai/commentary.types';
import { CommentaryService } from '../src/modules/ai/commentary.service';
import { ModerationService } from '../src/modules/ai/moderation.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { AuthRepository, CreateUserInput, UserRecord } from '../src/modules/auth/auth.types';
import { UserSlidingWindowLimiter } from '../src/modules/chat/chat.rateLimiter';
import { ChatService } from '../src/modules/chat/chat.service';
import {
  ChatBroadcastPayload,
  ChatMessageRecord,
  ChatRepository,
  CreateChatMessageInput,
} from '../src/modules/chat/chat.types';
import { MatchService } from '../src/modules/matches/matches.service';
import {
  BallDraft,
  BallRecord,
  MatchRecord,
  MatchRepository,
  PersistedBallResult,
} from '../src/modules/matches/matches.types';
import { buildLeaderboardFromRows } from '../src/modules/predictions/predictions.repository';
import { EXACT_MATCH_POINTS, getBucketForRuns } from '../src/modules/predictions/predictions.scoring';
import { PredictionsService } from '../src/modules/predictions/predictions.service';
import {
  BucketValue,
  CreatePredictionParams,
  FinalizeOverResult,
  LeaderboardEntry,
  PredictionRecord,
  PredictionsRepository,
} from '../src/modules/predictions/predictions.types';
import { RealtimeHub, WS_PATH } from '../src/modules/realtime/realtime.hub';
import { SimulatorService } from '../src/modules/simulator/simulator.service';

const TEST_JWT_SECRET = 'integration-test-jwt-secret-key-min-32-chars';

class MemAuthRepo implements AuthRepository {
  users = new Map<string, UserRecord>();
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

class MemMatchRepo implements MatchRepository {
  matches = new Map<string, MatchRecord>();
  balls = new Map<string, BallRecord[]>();
  private lock: Promise<void> = Promise.resolve();

  seed(match: MatchRecord) {
    this.matches.set(match.id, match);
    this.balls.set(match.id, []);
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
    const prev = this.lock;
    let release!: () => void;
    this.lock = prev.then(() => new Promise<void>((r) => (release = r)));
    await prev;
    try {
      const m = this.matches.get(matchId)!;
      const locked: MatchRecord = { ...m, lastSeq: m.lastSeq + 1, updatedAt: new Date() };
      const all = this.balls.get(matchId) ?? [];
      const cycle = all.filter((b) => b.cycleNumber === locked.cycleNumber);
      const dec = buildDraft(locked, cycle);
      const ball: BallRecord = {
        id: crypto.randomUUID(),
        matchId,
        seq: locked.lastSeq,
        ...dec.draft,
        createdAt: new Date(),
      };
      const updated: MatchRecord = {
        ...locked,
        status: dec.nextStatus,
        currentInnings: dec.nextCurrentInnings,
        cycleNumber: dec.nextCycleNumber,
      };
      this.balls.set(matchId, [...all, ball]);
      this.matches.set(matchId, updated);
      return {
        ball,
        match: updated,
        overCompleted: dec.overCompleted,
        inningsCompleted: dec.inningsCompleted,
        cycleStarted: dec.cycleStarted,
      };
    } finally {
      release();
    }
  }
}

class MemPredictionsRepo implements PredictionsRepository {
  rows = new Map<string, PredictionRecord>();
  constructor(private readonly matchRepo: MemMatchRepo, private readonly authRepo: MemAuthRepo) {}
  async createLockedPrediction(p: CreatePredictionParams): Promise<PredictionRecord> {
    const m = this.matchRepo.matches.get(p.matchId);
    if (!m) throw new AppError(404, 'Match not found', 'MATCH_NOT_FOUND');
    if (m.status === 'completed') throw new AppError(409, 'Match completed', 'MATCH_COMPLETED');
    const nextInnings = m.status === 'innings_break' ? m.currentInnings + 1 : m.currentInnings;
    const nextOver = (this.matchRepo.balls.get(p.matchId) ?? [])
      .filter((ball) => ball.cycleNumber === m.cycleNumber && ball.innings === nextInnings)
      .reduce((highest, ball) => Math.max(highest, ball.overNumber), 0) + 1;
    if (
      p.innings < nextInnings ||
      (p.innings === nextInnings && p.overNumber < nextOver)
    ) {
      throw new AppError(409, 'Over has already started', 'OVER_LOCKED');
    }
    if (p.innings !== nextInnings || p.overNumber !== nextOver) {
      throw new AppError(409, 'Prediction must be for the next over', 'NOT_NEXT_OVER');
    }
    const key = `${p.userId}:${p.matchId}:${m.cycleNumber}:${p.innings}:${p.overNumber}`;
    if (this.rows.has(key)) throw new AppError(409, 'Duplicate prediction', 'DUPLICATE_PREDICTION');
    const rec: PredictionRecord = {
      id: crypto.randomUUID(),
      userId: p.userId,
      matchId: p.matchId,
      cycleNumber: m.cycleNumber,
      innings: p.innings,
      overNumber: p.overNumber,
      bucket: p.bucket,
      points: null,
      actualRuns: null,
      scoredAt: null,
      createdAt: new Date(),
    };
    this.rows.set(key, rec);
    return rec;
  }
  async finalizeOverPredictions(
    matchId: string,
    cycleNumber: number,
    innings: number,
    overNumber: number,
    scoreFn: (b: BucketValue, runs: number) => number
  ): Promise<FinalizeOverResult | null> {
    const unscored = Array.from(this.rows.values()).filter(
      (r) =>
        r.matchId === matchId &&
        r.cycleNumber === cycleNumber &&
        r.innings === innings &&
        r.overNumber === overNumber &&
        r.points === null
    );
    if (unscored.length === 0) return null;
    const actualRuns = (this.matchRepo.balls.get(matchId) ?? [])
      .filter((b) => b.cycleNumber === cycleNumber && b.innings === innings && b.overNumber === overNumber)
      .reduce((s, b) => s + b.runs, 0);
    const now = new Date();
    for (const r of unscored) {
      r.points = scoreFn(r.bucket, actualRuns);
      r.actualRuns = actualRuns;
      r.scoredAt = now;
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
  }
  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const agg = new Map<
      string,
      { userId: string; name: string; totalPoints: number; correctPredictions: number; totalPredictions: number }
    >();
    for (const r of this.rows.values()) {
      if (r.matchId !== matchId || r.points === null) continue;
      const u = this.authRepo.users.get(r.userId);
      let e = agg.get(r.userId);
      if (!e) {
        e = {
          userId: r.userId,
          name: u?.name ?? 'Fan',
          totalPoints: 0,
          correctPredictions: 0,
          totalPredictions: 0,
        };
        agg.set(r.userId, e);
      }
      e.totalPoints += r.points;
      e.totalPredictions += 1;
      if (r.points === EXACT_MATCH_POINTS) e.correctPredictions += 1;
    }
    return buildLeaderboardFromRows(Array.from(agg.values()));
  }
  async getUserPredictions(matchId: string, userId: string) {
    return Array.from(this.rows.values()).filter((r) => r.matchId === matchId && r.userId === userId);
  }
}

class MemChatRepo implements ChatRepository {
  rows: ChatMessageRecord[] = [];
  constructor(private readonly authRepo: MemAuthRepo) {}
  async createMessage(input: CreateChatMessageInput) {
    const u = this.authRepo.users.get(input.userId);
    const rec: ChatMessageRecord = {
      id: crypto.randomUUID(),
      ...input,
      userName: u?.name ?? 'Fan',
      createdAt: new Date(),
    };
    this.rows.push(rec);
    return rec;
  }
  async getRecentMessages(matchId: string, limit: number) {
    return this.rows.filter((r) => r.matchId === matchId).slice(-limit);
  }
}

class MemCommentaryRepo implements CommentaryRepository {
  rows = new Map<string, CommentaryRecord>();
  async findByBallId(ballId: string) {
    return this.rows.get(ballId) ?? null;
  }
  async listBallsNeedingCommentary() {
    return [];
  }
  async saveCommentary(input: { ballId: string; text: string; source: 'ai' | 'fallback' }) {
    const existing = this.rows.get(input.ballId);
    if (existing && !(existing.source === 'fallback' && input.source === 'ai')) {
      return existing;
    }
    if (existing) {
      const upgraded = { ...existing, text: input.text, source: input.source };
      this.rows.set(input.ballId, upgraded);
      return upgraded;
    }
    const rec: CommentaryRecord = { id: crypto.randomUUID(), ...input, createdAt: new Date() };
    this.rows.set(input.ballId, rec);
    return rec;
  }
  async listByMatch() {
    return [];
  }
}

async function waitUntil(pred: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 15));
  }
}

function createRealtimeClient(baseUrl: string, matchId: string, since: number): WebSocket {
  const url = new URL(WS_PATH, baseUrl);
  url.protocol = 'ws:';
  url.searchParams.set('matchId', matchId);
  url.searchParams.set('since', String(since));
  return new WebSocket(url);
}

function waitForWebSocketOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
}

describe('End-to-End Full-Stack Integration (Milestone 9)', () => {
  let server: http.Server;
  let hub: RealtimeHub;
  let baseUrl: string;
  let authRepo: MemAuthRepo;
  let matchService: MatchService;
  let sockets: WebSocket[] = [];
  const scriptedRuns = [1, 2, 0, 4, 0, 1, 6, 4]; // Over 1 totals 8 runs ('6-10')
  let scriptIdx = 0;

  beforeEach(async () => {
    scriptIdx = 0;
    sockets = [];
    const aiClient = new AiClient({ geminiApiKey: '', groqApiKey: '' });
    authRepo = new MemAuthRepo();
    const authService = new AuthService(authRepo, {
      saltRounds: 4,
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
    });
    const matchRepo = new MemMatchRepo();
    matchRepo.seed({
      id: 'demo',
      name: 'Krikbuzz Live Demo T20',
      homeTeam: 'India',
      awayTeam: 'Australia',
      status: 'live',
      currentInnings: 1,
      oversPerInnings: 20,
      lastSeq: 0,
      cycleNumber: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    matchService = new MatchService(matchRepo);
    const predictionsService = new PredictionsService(
      new MemPredictionsRepo(matchRepo, authRepo),
      matchService
    );
    const chatService = new ChatService(
      new MemChatRepo(authRepo),
      matchService,
      new ModerationService(aiClient),
      new UserSlidingWindowLimiter(5, 10_000)
    );
    const commentaryService = new CommentaryService(
      new MemCommentaryRepo(),
      matchService,
      aiClient
    );
    const askMatchService = new AskMatchService(matchService, aiClient);
    const simulatorService = new SimulatorService(matchService, {
      defaultIntervalMs: 2500,
      outcomeGenerator: () => {
        const runs = scriptedRuns[scriptIdx % scriptedRuns.length];
        scriptIdx += 1;
        return {
          runs,
          batsmanRuns: runs,
          extras: 0,
          extraType: null,
          isLegal: true,
          isWicket: false,
          wicketType: null,
        };
      },
    });

    const app = createApp({
      authService,
      matchService,
      simulatorService,
      predictionsService,
      chatService,
      askMatchService,
      commentaryService,
    });
    server = http.createServer(app);
    hub = new RealtimeHub(server, matchService);

    predictionsService.attachToMatchService();
    predictionsService.onLeaderboardUpdated((matchId, payload) => {
      hub.emitToMatch(matchId, 'leaderboard', payload);
    });
    chatService.onMessagePublished((matchId, payload) => {
      hub.emitToMatch(matchId, 'chat', payload);
    });
    commentaryService.attachToMatchService();
    commentaryService.onCommentaryPublished((matchId, payload) => {
      hub.emitToMatch(matchId, 'commentary', payload);
    });

    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const s of sockets) {
      s.terminate();
    }
    await hub.close();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it('completes full fan lifecycle across REST + native WebSocket contracts', async () => {
    // 1. Health check
    const health = await request(baseUrl).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok' });

    // 2. Signup fans (role spoofing blocked) and provision admin
    const alice = await request(baseUrl).post('/api/auth/signup').send({
      email: 'alice@krikbuzz.test',
      password: 'password123',
      name: 'Alice',
      role: 'admin',
    });
    expect(alice.status).toBe(201);
    expect(alice.body.user.role).toBe('fan');

    const bob = await request(baseUrl).post('/api/auth/signup').send({
      email: 'bob@krikbuzz.test',
      password: 'password123',
      name: 'Bob',
    });
    expect(bob.status).toBe(201);

    const adminAuth = new AuthService(authRepo, { saltRounds: 4, jwtSecret: TEST_JWT_SECRET });
    const adminRec = await authRepo.createUser({
      email: 'admin@krikbuzz.test',
      name: 'Admin',
      passwordHash: await adminAuth.hashPassword('AdminStrong123!'),
      role: 'admin',
    });
    const adminToken = adminAuth.signToken({
      id: adminRec.id,
      email: adminRec.email,
      name: adminRec.name,
      role: 'admin',
    });

    // Fan cannot trigger simulator
    expect(
      (
        await request(baseUrl)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${alice.body.token}`)
      ).status
    ).toBe(403);

    // 3. Connect a raw WebSocket client and dispatch each JSON event by type.
    const receivedBalls: number[] = [];
    const receivedCommentary: CommentaryBroadcastPayload[] = [];
    const receivedChat: ChatBroadcastPayload[] = [];
    let liveLeaderboard: LeaderboardEntry[] = [];

    const fanSocket = createRealtimeClient(baseUrl, 'demo', 0);
    sockets.push(fanSocket);
    fanSocket.on('message', (data) => {
      const message = JSON.parse(data.toString()) as Record<string, unknown>;
      if (message.type === 'ball' && typeof message.seq === 'number') {
        receivedBalls.push(message.seq);
      } else if (message.type === 'commentary') {
        receivedCommentary.push(message as unknown as CommentaryBroadcastPayload);
      } else if (message.type === 'chat') {
        receivedChat.push(message as unknown as ChatBroadcastPayload);
      } else if (message.type === 'leaderboard' && Array.isArray(message.leaderboard)) {
        liveLeaderboard = message.leaderboard as LeaderboardEntry[];
      }
    });
    await waitForWebSocketOpen(fanSocket);
    await new Promise((r) => setTimeout(r, 40));

    // 4. Submit predictions before Over 1 starts
    expect(
      (
        await request(baseUrl)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${alice.body.token}`)
          .send({ innings: 1, over: 1, bucket: '6-10' })
      ).status
    ).toBe(201);
    expect(
      (
        await request(baseUrl)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${bob.body.token}`)
          .send({ innings: 1, over: 1, bucket: '11+' })
      ).status
    ).toBe(201);

    // Duplicate blocked
    expect(
      (
        await request(baseUrl)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${alice.body.token}`)
          .send({ innings: 1, over: 1, bucket: '0-5' })
      ).status
    ).toBe(409);

    // 5. Admin steps 6 balls (totalling 8 runs -> '6-10')
    for (let i = 0; i < 6; i += 1) {
      const step = await request(baseUrl)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'step' });
      expect(step.status).toBe(201);
      expect(step.body.ball.seq).toBe(i + 1);
    }

    // Late prediction rejected after over starts
    expect(
      (
        await request(baseUrl)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${alice.body.token}`)
          .send({ innings: 1, over: 1, bucket: '6-10' })
      ).status
    ).toBe(409);

    // Wait for realtime ball, commentary, and leaderboard push
    await waitUntil(
      () => receivedBalls.length === 6 && receivedCommentary.length === 6 && liveLeaderboard.length === 2
    );

    expect(receivedBalls).toEqual([1, 2, 3, 4, 5, 6]);
    expect(liveLeaderboard[0]).toMatchObject({ rank: 1, name: 'Alice', totalPoints: 10, correctPredictions: 1 });
    expect(liveLeaderboard[1]).toMatchObject({ rank: 2, name: 'Bob', totalPoints: 3, correctPredictions: 0 });

    // 6. Chat: moderation (422), allowed message broadcast, rate limit (429)
    const abusive = await request(baseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${alice.body.token}`)
      .send({ text: 'You are an idiot!' });
    expect(abusive.status).toBe(422);

    for (let i = 1; i <= 5; i += 1) {
      const ok = await request(baseUrl)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${bob.body.token}`)
        .send({ text: `Great shot ${i}!` });
      expect(ok.status).toBe(201);
    }
    const rateLimited = await request(baseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${bob.body.token}`)
      .send({ text: 'Spam 6!' });
    expect(rateLimited.status).toBe(429);

    await waitUntil(() => receivedChat.length === 5);
    expect(receivedChat.some((m) => m.text.includes('idiot'))).toBe(false);

    // 7. Ask the Match answers accurately from persisted match data
    const askRes = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current run rate?' });
    expect(askRes.status).toBe(200);
    expect(askRes.body.answer).toContain('8.00');

    // 8. Disconnect & reconnect replay (seq 7, 8)
    fanSocket.close();
    await new Promise((r) => setTimeout(r, 30));

    for (let i = 0; i < 2; i += 1) {
      await request(baseUrl)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'step' });
    }

    const replayed: number[] = [];
    const reconnectSocket = createRealtimeClient(baseUrl, 'demo', 6);
    sockets.push(reconnectSocket);
    reconnectSocket.on('message', (data) => {
      const message = JSON.parse(data.toString()) as Record<string, unknown>;
      if (message.type === 'ball' && typeof message.seq === 'number') replayed.push(message.seq);
    });
    await waitForWebSocketOpen(reconnectSocket);

    await waitUntil(() => replayed.length === 2);
    expect(replayed).toEqual([7, 8]);
  });
});
