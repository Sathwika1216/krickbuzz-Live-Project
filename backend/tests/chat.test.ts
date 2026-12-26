import crypto from 'crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { AiClient } from '../src/modules/ai/ai.client';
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
import { BallDraft, BallRecord, MatchRecord, MatchRepository } from '../src/modules/matches/matches.types';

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
  private readonly matches = new Map<string, MatchRecord>();
  seedMatch(m: MatchRecord) {
    this.matches.set(m.id, m);
  }
  async listMatches() {
    return Array.from(this.matches.values());
  }
  async findMatchById(id: string) {
    return this.matches.get(id) ?? null;
  }
  async getBallsSince() {
    return [] as BallRecord[];
  }
  async getCycleBalls() {
    return [] as BallRecord[];
  }
  async appendBallAtomic(_matchId: string, _fn: (m: MatchRecord, b: BallRecord[]) => {
    draft: BallDraft;
    nextStatus: MatchRecord['status'];
    nextCurrentInnings: number;
    nextCycleNumber: number;
    overCompleted: boolean;
    inningsCompleted: boolean;
    cycleStarted: boolean;
  }) {
    throw new Error('Not used in chat tests');
  }
}

class InMemoryChatRepository implements ChatRepository {
  public readonly messages: ChatMessageRecord[] = [];
  constructor(private readonly authRepo: InMemoryAuthRepository) {}

  async createMessage(input: CreateChatMessageInput): Promise<ChatMessageRecord> {
    const user = this.authRepo.users.get(input.userId);
    const rec: ChatMessageRecord = {
      id: crypto.randomUUID(),
      matchId: input.matchId,
      userId: input.userId,
      userName: user?.name ?? 'Fan',
      text: input.text,
      createdAt: new Date(),
    };
    this.messages.push(rec);
    return rec;
  }

  async getRecentMessages(matchId: string, limit: number): Promise<ChatMessageRecord[]> {
    return this.messages.filter((m) => m.matchId === matchId).slice(-limit);
  }
}

describe('Fan Chat, Rate Limiting, and AI Moderation (M6)', () => {
  let authRepo: InMemoryAuthRepository;
  let authService: AuthService;
  let matchRepo: InMemoryMatchRepository;
  let matchService: MatchService;
  let chatRepo: InMemoryChatRepository;
  let currentNow: number;
  let limiter: UserSlidingWindowLimiter;
  let broadcastLog: Array<{ matchId: string; payload: ChatBroadcastPayload }>;

  function buildApp(aiClient?: AiClient) {
    const moderation = new ModerationService(aiClient ?? new AiClient({ geminiApiKey: '' }));
    const chatService = new ChatService(chatRepo, matchService, moderation, limiter);
    chatService.onMessagePublished((matchId, payload) => {
      broadcastLog.push({ matchId, payload });
    });
    return {
      app: createApp({ authService, matchService, chatService }),
      chatService,
    };
  }

  async function signupFan(email: string, name: string) {
    const { app } = buildApp();
    const res = await request(app).post('/api/auth/signup').send({
      email,
      password: 'password123',
      name,
    });
    return { token: res.body.token as string, userId: res.body.user.id as string };
  }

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
      oversPerInnings: 20,
      lastSeq: 0,
      cycleNumber: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    matchService = new MatchService(matchRepo);
    chatRepo = new InMemoryChatRepository(authRepo);
    currentNow = 1_700_000_000_000;
    limiter = new UserSlidingWindowLimiter(5, 10_000, () => currentNow);
    broadcastLog = [];
  });

  it('requires auth, validates match existence and message length', async () => {
    const { app } = buildApp();
    expect((await request(app).post('/api/matches/demo/chat').send({ text: 'Hello' })).status).toBe(
      401
    );

    const { token } = await signupFan('fan@ex.com', 'Fan');

    expect(
      (
        await request(app)
          .post('/api/matches/unknown/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: 'Hello' })
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: '   ' })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${token}`)
          .send({ text: 'x'.repeat(301) })
      ).status
    ).toBe(400);
  });

  it('persists and broadcasts approved chat messages', async () => {
    const { app } = buildApp();
    const { token, userId } = await signupFan('fan@ex.com', 'Rohit Fan');

    const res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'What a brilliant six!' });

    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({
      matchId: 'demo',
      userId,
      userName: 'Rohit Fan',
      text: 'What a brilliant six!',
    });

    expect(chatRepo.messages).toHaveLength(1);
    expect(broadcastLog).toHaveLength(1);
    expect(broadcastLog[0].matchId).toBe('demo');

    const history = await request(app).get('/api/matches/demo/chat');
    expect(history.status).toBe(200);
    expect(history.body.messages).toHaveLength(1);
  });

  it('rejects abusive messages with 422 without saving or broadcasting (fallback & AI)', async () => {
    const { app } = buildApp();
    const { token } = await signupFan('fan@ex.com', 'Fan');

    const blockedFallback = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'You are such an idiot!' });

    expect(blockedFallback.status).toBe(422);
    expect(blockedFallback.body.code).toBe('MODERATION_REJECTED');
    expect(chatRepo.messages).toHaveLength(0);
    expect(broadcastLog).toHaveLength(0);

    // Subtle harassment caught by mocked AI provider
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { text: JSON.stringify({ allowed: false, reason: 'Harassment detected by AI' }) },
              ],
            },
          },
        ],
      }),
    });
    const aiClient = new AiClient({
      provider: 'gemini',
      geminiApiKey: 'test-key-not-real',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    const { app: aiApp } = buildApp(aiClient);

    const blockedAi = await request(aiApp)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Nobody wants you here, get lost forever' });

    expect(blockedAi.status).toBe(422);
    expect(blockedAi.body.error).toBe('Harassment detected by AI');
    expect(blockedAi.body.details).toEqual({ source: 'ai' });
    expect(chatRepo.messages).toHaveLength(0);
    expect(broadcastLog).toHaveLength(0);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('blocks normalized punctuation, spacing, repetition, and zero-width moderation evasions', async () => {
    const { app } = buildApp();
    const { token } = await signupFan('evasion@ex.com', 'Fan');
    const evasiveMessages = [
      `${['f', 'u', 'c', 'k'].join('.')} off`,
      ['i', 'd', 'i', 'o', 't'].join(' '),
      ['f', 'u', 'u', 'u', 'u', 'c', 'k', 'i', 'n', 'g'].join(''),
      ['i\u200B', 'd', 'i', 'o', 't'].join(''),
    ];

    for (const text of evasiveMessages) {
      const response = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${token}`)
        .send({ text });
      expect(response.status).toBe(422);
      expect(response.body.code).toBe('MODERATION_REJECTED');
    }

    expect(chatRepo.messages).toHaveLength(0);
    expect(broadcastLog).toHaveLength(0);
  });

  it('handles AI provider failures safely using fallback moderation', async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error('Network down'));
    const aiClient = new AiClient({
      provider: 'groq',
      groqApiKey: 'test-key-not-real',
      fetchFn: failingFetch as unknown as typeof fetch,
    });
    const { app } = buildApp(aiClient);
    const { token } = await signupFan('fan@ex.com', 'Fan');

    // Benign message passes via fallback when AI fails
    const okRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Huge six over long-on!' });
    expect(okRes.status).toBe(201);

    // Abusive message is still blocked by deterministic fallback even when AI fails
    const badRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'This umpire is fucking blind' });
    expect(badRes.status).toBe(422);
    expect(chatRepo.messages).toHaveLength(1);
  });

  it('enforces 5 messages per 10 seconds per userId, preventing bypass via new JWT/reconnect', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ allowed: true, reason: 'ok' }) } }],
      }),
    });
    const aiClient = new AiClient({
      provider: 'groq',
      groqApiKey: 'test-key-not-real',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    const { app } = buildApp(aiClient);
    const fan1 = await signupFan('fan1@ex.com', 'Fan 1');
    const fan2 = await signupFan('fan2@ex.com', 'Fan 2');

    for (let i = 1; i <= 5; i += 1) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan1.token}`)
        .send({ text: `Cheer ${i}!` });
      expect(res.status).toBe(201);
      currentNow += 500;
    }

    // Re-login to obtain a brand-new JWT token — must STILL be rate-limited by userId
    const relogin = await request(app).post('/api/auth/login').send({
      email: 'fan1@ex.com',
      password: 'password123',
    });
    const freshToken = relogin.body.token as string;

    const sixth = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ text: 'Cheer 6!' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.code).toBe('RATE_LIMITED');
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    // Rate limit fired BEFORE calling AI moderation
    expect(mockFetch).toHaveBeenCalledTimes(5);

    // Another user is unaffected
    const fan2Res = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ text: 'Go India!' });
    expect(fan2Res.status).toBe(201);

    // After sliding window passes (> 10s), fan1 can send again
    currentNow += 10_000;
    const afterReset = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ text: 'Back after cooldown!' });
    expect(afterReset.status).toBe(201);
  });
});
