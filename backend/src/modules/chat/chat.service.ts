import { AppError } from '../../middleware/errorHandler';
import { ModerationService } from '../ai/moderation.service';
import { MatchService } from '../matches/matches.service';
import { UserSlidingWindowLimiter } from './chat.rateLimiter';
import { ChatBroadcastPayload, ChatMessageRecord, ChatRepository } from './chat.types';

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export type ChatPublishedListener = (matchId: string, payload: ChatBroadcastPayload) => void;

export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(
      429,
      `Too many messages. Please wait ${retryAfterSeconds}s before sending another message.`,
      'RATE_LIMITED'
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class ChatService {
  private readonly listeners = new Set<ChatPublishedListener>();
  private readonly limiter: UserSlidingWindowLimiter;

  constructor(
    private readonly repository: ChatRepository,
    private readonly matchService: MatchService,
    private readonly moderationService: ModerationService,
    limiter?: UserSlidingWindowLimiter
  ) {
    this.limiter = limiter ?? new UserSlidingWindowLimiter(CHAT_RATE_LIMIT_MAX, CHAT_RATE_LIMIT_WINDOW_MS);
  }

  onMessagePublished(listener: ChatPublishedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async getRecentMessages(matchId: string, limit = 50): Promise<ChatBroadcastPayload[]> {
    const match = await this.matchService.getMatchById(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
    }

    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);
    const messages = await this.repository.getRecentMessages(matchId, safeLimit);
    return messages.map(toBroadcastPayload);
  }

  async postMessage(params: {
    matchId: string;
    userId: string;
    text: string;
  }): Promise<ChatBroadcastPayload> {
    const match = await this.matchService.getMatchById(params.matchId);
    if (!match) {
      throw new AppError(404, `Match '${params.matchId}' not found`, 'MATCH_NOT_FOUND');
    }

    // 1. Enforce server-side per-user rate limit (5 messages / 10s) keyed by userId.
    const rate = this.limiter.consume(params.userId);
    if (!rate.allowed) {
      throw new RateLimitError(rate.retryAfterSeconds);
    }

    // 2. Run AI moderation BEFORE persisting or broadcasting anything.
    const moderation = await this.moderationService.moderate(params.text);
    if (!moderation.allowed) {
      throw new AppError(422, moderation.reason, 'MODERATION_REJECTED', {
        source: moderation.source,
      });
    }

    // 3. Persist approved message.
    const saved = await this.repository.createMessage({
      matchId: params.matchId,
      userId: params.userId,
      text: params.text,
    });
    const payload = toBroadcastPayload(saved);

    // 4. Broadcast via Socket.IO room ONLY after moderation & persistence succeed.
    for (const listener of this.listeners) {
      listener(params.matchId, payload);
    }

    return payload;
  }
}

function toBroadcastPayload(record: ChatMessageRecord): ChatBroadcastPayload {
  return {
    id: record.id,
    matchId: record.matchId,
    userId: record.userId,
    userName: record.userName,
    text: record.text,
    createdAt: record.createdAt.toISOString(),
  };
}
