export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  check(key: string): RateLimitResult {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    if (this.buckets.size > this.maxKeys) {
      for (const [k, times] of this.buckets.entries()) {
        if (times.length === 0 || times[times.length - 1]! < cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    const existing = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (existing.length >= this.maxRequests) {
      const oldest = existing[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, existing);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    existing.push(now);
    this.buckets.set(key, existing);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.length),
      retryAfterSeconds: 0,
    };
  }
}
