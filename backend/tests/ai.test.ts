import crypto from 'crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { AiClient } from '../src/modules/ai/ai.client';
import { AskMatchService } from '../src/modules/ai/ask.service';
import {
  CommentaryBroadcastPayload,
  CommentaryRecord,
  CommentaryRepository,
} from '../src/modules/ai/commentary.types';
import { CommentaryService } from '../src/modules/ai/commentary.service';
import { MatchService } from '../src/modules/matches/matches.service';
import {
  BallDraft,
  BallRecord,
  MatchRecord,
  MatchRepository,
  PersistedBallResult,
} from '../src/modules/matches/matches.types';

class InMemoryMatchRepository implements MatchRepository {
  public readonly matches = new Map<string, MatchRecord>();
  public readonly balls = new Map<string, BallRecord[]>();
  seedMatch(m: MatchRecord) {
    this.matches.set(m.id, { ...m });
    this.balls.set(m.id, []);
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
    const match = this.matches.get(matchId)!;
    const lockedMatch: MatchRecord = { ...match, lastSeq: match.lastSeq + 1, updatedAt: new Date() };
    const existing = this.balls.get(matchId) ?? [];
    const cycleBalls = existing.filter((b) => b.cycleNumber === lockedMatch.cycleNumber);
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
    this.balls.set(matchId, [...existing, ball]);
    this.matches.set(matchId, updatedMatch);
    return {
      ball,
      match: updatedMatch,
      overCompleted: decision.overCompleted,
      inningsCompleted: decision.inningsCompleted,
      cycleStarted: decision.cycleStarted,
    };
  }
}

class InMemoryCommentaryRepository implements CommentaryRepository {
  public readonly records = new Map<string, CommentaryRecord>();
  private readonly seqByBallId = new Map<string, number>();

  constructor(private readonly matchRepo: InMemoryMatchRepository) {}

  registerSeq(ballId: string, seq: number) {
    this.seqByBallId.set(ballId, seq);
  }

  async findByBallId(ballId: string) {
    return this.records.get(ballId) ?? null;
  }

  async listBallsNeedingCommentary(matchId: string, afterSeq: number, limit: number) {
    return (this.matchRepo.balls.get(matchId) ?? [])
      .filter((ball) => ball.seq > afterSeq)
      .filter((ball) => {
        const commentary = this.records.get(ball.id);
        return !commentary || commentary.source === 'fallback';
      })
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit)
      .map((ball) => ({
        id: ball.id,
        matchId: ball.matchId,
        seq: ball.seq,
        overNumber: ball.overNumber,
        ballNumber: ball.ballNumber,
        runs: ball.runs,
        batsmanRuns: ball.batsmanRuns,
        extras: ball.extras,
        extraType: ball.extraType,
        isLegal: ball.isLegal,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType,
      }));
  }

  async saveCommentary(input: { ballId: string; text: string; source: 'ai' | 'fallback' }) {
    const existing = this.records.get(input.ballId);
    if (existing) {
      if (existing.source === 'fallback' && input.source === 'ai') {
        const upgraded = { ...existing, text: input.text, source: input.source };
        this.records.set(input.ballId, upgraded);
        return upgraded;
      }
      return existing;
    }
    const rec: CommentaryRecord = {
      id: crypto.randomUUID(),
      ballId: input.ballId,
      text: input.text,
      source: input.source,
      createdAt: new Date(),
    };
    this.records.set(input.ballId, rec);
    return rec;
  }

  async listByMatch(_matchId: string, limit: number) {
    return Array.from(this.records.values())
      .map((rec) => ({ ...rec, seq: this.seqByBallId.get(rec.ballId) ?? 0 }))
      .sort((a, b) => a.seq - b.seq)
      .slice(-limit);
  }
}

describe('AI Commentary and Ask the Match (M7)', () => {
  let matchRepo: InMemoryMatchRepository;
  let matchService: MatchService;
  let commentaryRepo: InMemoryCommentaryRepository;

  beforeEach(() => {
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
    commentaryRepo = new InMemoryCommentaryRepository(matchRepo);
  });

  it('generates AI commentary strictly from ball data, deduplicates per ballId, and never blocks live feed', async () => {
    let capturedPrompt = '';
    const mockFetch = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      capturedPrompt = String(init.body);
      await new Promise((r) => setTimeout(r, 80));
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: 'What a hit! A massive six sails over the rope!' }],
              },
            },
          ],
        }),
      };
    });

    const aiClient = new AiClient({
      provider: 'gemini',
      geminiApiKey: 'test-key',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    const commentaryService = new CommentaryService(commentaryRepo, matchService, aiClient);
    const emitted: CommentaryBroadcastPayload[] = [];
    commentaryService.onCommentaryPublished((_matchId, payload) => emitted.push(payload));
    commentaryService.attachToMatchService();

    const start = Date.now();
    const persisted = await matchService.recordSimulatedDelivery('demo', {
      runs: 6,
      batsmanRuns: 6,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    });
    const elapsedMs = Date.now() - start;

    // Ball persistence must return immediately without waiting for the 80ms AI call
    expect(elapsedMs).toBeLessThan(50);

    commentaryRepo.registerSeq(persisted.ball.id, persisted.ball.seq);

    // Wait for async commentary generation to finish
    await new Promise((r) => setTimeout(r, 150));

    // Verify player names were NOT passed to the LLM
    const parsedBody = JSON.parse(capturedPrompt) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    const userText = parsedBody.contents[0].parts[0].text;
    expect(userText).not.toContain('Rohit');
    expect(userText).not.toContain('Starc');
    expect(userText).toContain('"runs":6');

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      matchId: 'demo',
      ballId: persisted.ball.id,
      seq: 1,
      source: 'ai',
      text: 'What a hit! A massive six sails over the rope!',
    });

    // Calling again for the same ballId must NOT invoke the AI API a second time
    await commentaryService.generateForBall({
      ...persisted.ball,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Verify GET /api/matches/demo/commentary returns saved commentary
    const askMatchService = new AskMatchService(matchService, aiClient);
    const app = createApp({ matchService, commentaryService, askMatchService });
    const listRes = await request(app).get('/api/matches/demo/commentary');
    expect(listRes.status).toBe(200);
    expect(listRes.body.commentary).toHaveLength(1);
    expect(listRes.body.commentary[0].seq).toBe(1);
  });

  it('uses safe deterministic fallback commentary when AI fails', async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error('Provider timeout'));
    const aiClient = new AiClient({
      provider: 'groq',
      groqApiKey: 'test-key',
      fetchFn: failingFetch as unknown as typeof fetch,
      sleepFn: async () => undefined,
    });
    const commentaryService = new CommentaryService(commentaryRepo, matchService, aiClient);

    const persisted = await matchService.recordSimulatedDelivery('demo', {
      runs: 0,
      batsmanRuns: 0,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketType: 'bowled',
    });

    const result = await commentaryService.generateForBall(persisted.ball);
    expect(result).not.toBeNull();
    expect(result!.source).toBe('fallback');
    expect(result!.text).toMatch(/wicket/i);
    expect(result!.text).toMatch(/bowled/i);
  });

  it('logs AI usage metadata without prompts or credentials', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const aiClient = new AiClient({
      provider: 'gemini',
      geminiApiKey: 'private-test-key',
      fetchFn: vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Grounded answer.' }] } }],
        }),
      }) as unknown as typeof fetch,
    });

    try {
      await aiClient.generateText({
        feature: 'ask',
        userPrompt: 'private question that must not appear in logs',
      });
      const usageLog = logSpy.mock.calls
        .map(([entry]) => String(entry))
        .find((entry) => entry.includes('"message":"AI usage"'));
      expect(usageLog).toBeDefined();
      expect(JSON.parse(usageLog!)).toMatchObject({
        message: 'AI usage',
        provider: 'gemini',
        feature: 'ask',
        outcome: 'success',
        outputCharacters: 16,
      });
      expect(usageLog).not.toContain('private question');
      expect(usageLog).not.toContain('private-test-key');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('retries provider rate limits using Retry-After and upgrades fallback during backfill', async () => {
    let providerAvailable = false;
    const mockFetch = vi.fn().mockImplementation(async () => {
      if (!providerAvailable) {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '2' }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'A clean single keeps the innings moving.' }] } }],
        }),
      };
    });
    const sleepFn = vi.fn().mockResolvedValue(undefined);
    const aiClient = new AiClient({
      provider: 'gemini',
      geminiApiKey: 'test-key',
      fetchFn: mockFetch as unknown as typeof fetch,
      sleepFn,
    });
    const commentaryService = new CommentaryService(commentaryRepo, matchService, aiClient);
    const persisted = await matchService.recordSimulatedDelivery('demo', {
      runs: 1,
      batsmanRuns: 1,
      extras: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    });

    const initial = await commentaryService.generateForBall(persisted.ball);
    expect(initial?.source).toBe('fallback');
    expect(sleepFn).toHaveBeenCalledWith(2_000);

    providerAvailable = true;
    expect(await commentaryService.backfillRecentCommentary()).toBe(1);
    expect((await commentaryRepo.findByBallId(persisted.ball.id))?.source).toBe('ai');
    expect((await commentaryRepo.findByBallId(persisted.ball.id))?.text).toContain('clean single');
  });

  it('answers deterministic match stats directly from stored data without calling the LLM', async () => {
    const mockFetch = vi.fn();
    const aiClient = new AiClient({
      provider: 'gemini',
      geminiApiKey: 'test-key',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    const askMatchService = new AskMatchService(matchService, aiClient);
    const commentaryService = new CommentaryService(commentaryRepo, matchService, aiClient);
    const app = createApp({ matchService, askMatchService, commentaryService });

    // Seed over 1: 6, 4, 0, 1, 6, W (17 runs, 1 wicket, 1 four, 2 sixes)
    const outcomes = [
      { runs: 6, batsmanRuns: 6, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null },
      { runs: 4, batsmanRuns: 4, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null },
      { runs: 0, batsmanRuns: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null },
      { runs: 1, batsmanRuns: 1, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null },
      { runs: 6, batsmanRuns: 6, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null },
      { runs: 0, batsmanRuns: 0, extras: 0, extraType: null, isLegal: true, isWicket: true, wicketType: 'caught' },
    ];
    for (const outcome of outcomes) {
      await matchService.recordSimulatedDelivery('demo', outcome);
    }

    const topScorer = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });
    expect(topScorer.status).toBe(200);
    expect(topScorer.body.source).toBe('sql');
    expect(topScorer.body.answer).toContain('Rohit Sharma');
    expect(topScorer.body.answer).toContain('11');

    const wickets = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many wickets have fallen?' });
    expect(wickets.body.answer).toContain('1 wicket');

    const totalRuns = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many total runs have been scored?' });
    expect(totalRuns.body.source).toBe('sql');
    expect(totalRuns.body.answer).toContain('17 runs');

    const crr = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current run rate?' });
    expect(crr.body.answer).toContain('17.00');

    const winner = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who won the match?' });
    expect(winner.body.source).toBe('sql');
    expect(winner.body.answer).toMatch(/still in progress/i);

    const prevOver = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many runs were scored in the previous over?' });
    expect(prevOver.body.answer).toContain('17 runs');

    const sixes = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who scored the most sixes?' });
    expect(sixes.body.answer).toContain('Rohit Sharma');

    const boundaries = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many boundaries have been hit?' });
    expect(boundaries.body.answer).toContain('3 boundaries');
    expect(boundaries.body.answer).toContain('1 four');
    expect(boundaries.body.answer).toContain('2 sixes');

    // None of the deterministic stat queries should call the LLM
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('grounds open-ended questions safely and handles unanswerable/failed AI calls', async () => {
    const unconfiguredClient = new AiClient({ geminiApiKey: '', groqApiKey: '' });
    const askMatchService = new AskMatchService(matchService, unconfiguredClient);
    const commentaryService = new CommentaryService(commentaryRepo, matchService, unconfiguredClient);
    const app = createApp({ matchService, askMatchService, commentaryService });

    const missingMatch = await request(app)
      .post('/api/matches/nope/ask')
      .send({ question: 'Who is winning?' });
    expect(missingMatch.status).toBe(404);

    const badReq = await request(app).post('/api/matches/demo/ask').send({ question: 'x' });
    expect(badReq.status).toBe(400);

    const unanswerable = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who won the 2011 World Cup?' });
    expect(unanswerable.status).toBe(200);
    expect(unanswerable.body.source).toBe('sql');
    expect(unanswerable.body.answer).toMatch(/still in progress/i);

    const groundedFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: 'This information is unavailable in the stored match data.' }],
            },
          },
        ],
      }),
    });
    const groundedClient = new AiClient({
      provider: 'gemini',
      geminiApiKey: 'test-key',
      fetchFn: groundedFetch as unknown as typeof fetch,
    });
    const groundedApp = createApp({
      matchService,
      askMatchService: new AskMatchService(matchService, groundedClient),
      commentaryService,
    });
    const aiResp = await request(groundedApp)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the pitch weather forecast?' });
    expect(aiResp.status).toBe(200);
    expect(aiResp.body.source).toBe('unavailable');
    expect(aiResp.body.answer).toMatch(/unavailable/i);
    expect(groundedFetch).not.toHaveBeenCalled();

    const hallucinatingFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: 'India have scored 99 runs in this match.' }],
            },
          },
        ],
      }),
    });
    const guardedApp = createApp({
      matchService,
      askMatchService: new AskMatchService(
        matchService,
        new AiClient({
          provider: 'gemini',
          geminiApiKey: 'test-key',
          fetchFn: hallucinatingFetch as unknown as typeof fetch,
        })
      ),
      commentaryService,
    });
    const hallucination = await request(guardedApp)
      .post('/api/matches/demo/ask')
      .send({ question: 'Tell me about the match.' });
    expect(hallucination.body.source).toBe('unavailable');
    expect(hallucination.body.answer).toMatch(/unavailable/i);
  });

  it('rate-limits Ask the Match requests per client IP', async () => {
    const aiClient = new AiClient({ geminiApiKey: '' });
    const app = createApp({
      matchService,
      askMatchService: new AskMatchService(matchService, aiClient),
      commentaryService: new CommentaryService(commentaryRepo, matchService, aiClient),
    });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await request(app)
        .post('/api/matches/demo/ask')
        .send({ question: 'What is the current score?' });
      expect(response.status).toBe(200);
    }

    const limited = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current score?' });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});
