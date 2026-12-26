import { logger } from '../../config/logger';
import { MatchService } from '../matches/matches.service';
import { AiClient } from './ai.client';
import {
  CommentaryBallInput,
  CommentaryBroadcastPayload,
  CommentaryRepository,
} from './commentary.types';

export type CommentaryPublishedListener = (
  matchId: string,
  payload: CommentaryBroadcastPayload
) => void;

const COMMENTARY_SYSTEM_PROMPT = [
  'You are a crisp live cricket commentator.',
  'Write EXACTLY one short, exciting sentence (max 16 words) describing ONLY the supplied delivery JSON.',
  'Do NOT invent player names, team names, venues, or match statistics.',
  'Do NOT include quotes or markdown.',
].join(' ');

export function buildFallbackCommentary(ball: CommentaryBallInput): string {
  if (ball.isWicket) {
    const dismissal = ball.wicketType ? ball.wicketType.replace(/_/g, ' ') : 'out';
    return `Wicket! Crucial breakthrough, dismissed (${dismissal})!`;
  }
  if (ball.extraType === 'wide') {
    return ball.extras > 1
      ? `Wide ball! ${ball.extras} extra runs conceded.`
      : 'Wide ball! An extra run added to the total.';
  }
  if (ball.extraType === 'no_ball') {
    return ball.batsmanRuns >= 4
      ? `No-ball and hammered for ${ball.batsmanRuns}! Big bonus runs.`
      : `No-ball! ${ball.runs} total runs added and an extra delivery to come.`;
  }
  if (ball.extraType === 'bye') {
    return `${ball.extras} ${ball.extras === 1 ? 'bye' : 'byes'} sneaked through safely.`;
  }
  if (ball.extraType === 'leg_bye') {
    return `${ball.extras} leg ${ball.extras === 1 ? 'bye' : 'byes'} added to the score.`;
  }
  if (ball.runs === 6) return 'What a hit! A massive six sailing over the boundary!';
  if (ball.runs === 4) return 'Cracking shot! Raced away cleanly to the boundary for four!';
  if (ball.runs === 3) return 'Good placement in the gap, they sprint back for three.';
  if (ball.runs === 2) return 'Well run! A sharp double keeps the scoreboard ticking.';
  if (ball.runs === 1) return 'Rotated cleanly for a quick single.';
  return 'Solid delivery, dot ball with no run scored.';
}

function sanitizeCommentaryLine(raw: string): string | null {
  const oneLine = raw.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  if (!oneLine || oneLine.length < 6) return null;
  if (oneLine.length <= 180) return oneLine;
  return `${oneLine.slice(0, 177).trimEnd()}...`;
}

export class CommentaryService {
  private readonly inFlight = new Set<string>();
  private readonly listeners = new Set<CommentaryPublishedListener>();
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly retryAttempts = new Map<string, number>();

  constructor(
    private readonly repository: CommentaryRepository,
    private readonly matchService: MatchService,
    private readonly aiClient: AiClient
  ) {}

  onCommentaryPublished(listener: CommentaryPublishedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Generates, persists, and emits one short commentary line for a single delivery.
   * Deduplicated by ballId and guaranteed never to throw upstream.
   */
  async generateForBall(
    ball: CommentaryBallInput,
    options: { retryFallback?: boolean } = {}
  ): Promise<CommentaryBroadcastPayload | null> {
    if (this.inFlight.has(ball.id)) {
      return null;
    }

    this.inFlight.add(ball.id);
    try {
      const existing = await this.repository.findByBallId(ball.id);
      if (existing && (existing.source === 'ai' || !options.retryFallback)) {
        return {
          id: existing.id,
          matchId: ball.matchId,
          ballId: existing.ballId,
          seq: ball.seq,
          text: existing.text,
          source: existing.source,
          createdAt: existing.createdAt.toISOString(),
        };
      }

      // Pass strictly ball-level data — never player names or invented stats.
      const ballData = {
        runs: ball.runs,
        wicket: ball.isWicket,
        over: Math.max(0, ball.overNumber - 1),
        ball: ball.ballNumber,
        ...(ball.extraType ? { extraType: ball.extraType, extras: ball.extras } : {}),
        ...(ball.isWicket && ball.wicketType ? { wicketType: ball.wicketType } : {}),
      };

      let text: string | null = null;
      let source: 'ai' | 'fallback' = 'fallback';

      if (this.aiClient.isConfigured()) {
        const aiText = await this.aiClient.generateText({
          feature: 'commentary',
          systemPrompt: COMMENTARY_SYSTEM_PROMPT,
          userPrompt: `Ball data: ${JSON.stringify(ballData)}`,
          maxTokens: 50,
          temperature: 0.6,
        });
        const cleaned = aiText ? sanitizeCommentaryLine(aiText) : null;
        if (cleaned) {
          text = cleaned;
          source = 'ai';
        }
      }

      if (!text) {
        logger.warn('AI commentary fallback used', {
          matchId: ball.matchId,
          ballId: ball.id,
          seq: ball.seq,
          provider: this.aiClient.getProvider(),
          providerConfigured: this.aiClient.isConfigured(),
        });
        if (existing) {
          this.scheduleAiRetry(ball);
          return {
            id: existing.id,
            matchId: ball.matchId,
            ballId: existing.ballId,
            seq: ball.seq,
            text: existing.text,
            source: existing.source,
            createdAt: existing.createdAt.toISOString(),
          };
        }
        text = buildFallbackCommentary(ball);
        source = 'fallback';
      }

      const saved = await this.repository.saveCommentary({
        ballId: ball.id,
        text,
        source,
      });

      const payload: CommentaryBroadcastPayload = {
        id: saved.id,
        matchId: ball.matchId,
        ballId: saved.ballId,
        seq: ball.seq,
        text: saved.text,
        source: saved.source,
        createdAt: saved.createdAt.toISOString(),
      };

      for (const listener of this.listeners) {
        listener(ball.matchId, payload);
      }

      if (source === 'fallback' && this.aiClient.isConfigured()) {
        this.scheduleAiRetry(ball);
      } else if (source === 'ai') {
        this.clearAiRetry(ball.id);
      }

      return payload;
    } catch (err) {
      logger.error('Failed to generate commentary for ball', {
        matchId: ball.matchId,
        ballId: ball.id,
        seq: ball.seq,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    } finally {
      this.inFlight.delete(ball.id);
    }
  }

  async backfillRecentCommentary(limitPerMatch = 100): Promise<number> {
    const matches = await this.matchService.listMatches();
    let queued = 0;
    for (const match of matches) {
      let afterSeq = Math.max(0, match.lastSeq - limitPerMatch);
      while (true) {
        const balls = await this.repository.listBallsNeedingCommentary(
          match.id,
          afterSeq,
          Math.min(25, limitPerMatch)
        );
        if (balls.length === 0) break;
        for (const ball of balls) {
          await this.generateForBall(ball, { retryFallback: true });
          queued += 1;
        }
        afterSeq = balls[balls.length - 1].seq;
        if (balls.length < Math.min(25, limitPerMatch)) break;
      }
    }
    return queued;
  }

  private scheduleAiRetry(ball: CommentaryBallInput): void {
    if (this.retryTimers.has(ball.id)) return;
    const attempt = this.retryAttempts.get(ball.id) ?? 0;
    const delaysMs = [5_000, 30_000, 120_000];
    if (attempt >= delaysMs.length) {
      this.retryAttempts.delete(ball.id);
      return;
    }
    const timer = setTimeout(() => {
      this.retryTimers.delete(ball.id);
      this.retryAttempts.set(ball.id, attempt + 1);
      void this.generateForBall(ball, { retryFallback: true }).then((result) => {
        if (!result) this.scheduleAiRetry(ball);
      });
    }, delaysMs[attempt]);
    timer.unref?.();
    this.retryTimers.set(ball.id, timer);
  }

  private clearAiRetry(ballId: string): void {
    const timer = this.retryTimers.get(ballId);
    if (timer) clearTimeout(timer);
    this.retryTimers.delete(ballId);
    this.retryAttempts.delete(ballId);
  }

  async getMatchCommentary(matchId: string, limit = 50): Promise<CommentaryBroadcastPayload[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);
    const items = await this.repository.listByMatch(matchId, safeLimit);
    return items.map((item) => ({
      id: item.id,
      matchId,
      ballId: item.ballId,
      seq: item.seq,
      text: item.text,
      source: item.source,
      createdAt: item.createdAt.toISOString(),
    }));
  }

  /**
   * Hooks asynchronously into MatchService so AI commentary NEVER blocks ball persistence
   * or WebSocket delivery broadcasting.
   */
  attachToMatchService(): () => void {
    return this.matchService.onBallPersisted((result) => {
      const { ball } = result;
      setImmediate(() => {
        void this.generateForBall({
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
        });
      });
    });
  }
}
