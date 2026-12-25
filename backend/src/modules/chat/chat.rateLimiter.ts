export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Per-user sliding-window rate limiter keyed strictly by userId (never socketId),
 * so disconnecting/reconnecting cannot bypass chat rate limits.
 */
export class UserSlidingWindowLimiter {
  private readonly timestamps = new Map<string, number[]>();

  constructor(
    private readonly maxRequests = 5,
    private readonly windowMs = 10_000,
    private readonly nowFn: () => number = () => Date.now()
  ) {}

  consume(userId: string): RateLimitResult {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const recent = (this.timestamps.get(userId) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      const oldestInWindow = recent[0];
      const retryAfterMs = Math.max(1, oldestInWindow + this.windowMs - now);
      this.timestamps.set(userId, recent);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(now);
    this.timestamps.set(userId, recent);

    if (this.timestamps.size > 5000) {
      this.prune(cutoff);
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterSeconds: 0,
    };
  }

  private prune(cutoff: number): void {
    for (const [userId, list] of this.timestamps.entries()) {
      const filtered = list.filter((ts) => ts > cutoff);
      if (filtered.length === 0) {
        this.timestamps.delete(userId);
      } else {
        this.timestamps.set(userId, filtered);
      }
    }
  }

  reset(userId?: string): void {
    if (userId) {
      this.timestamps.delete(userId);
    } else {
      this.timestamps.clear();
    }
  }
}
