export type RateLimitDecision =
  { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number };

interface WindowEntry {
  timestamps: number[];
  windowMs: number;
}

/** При превышении числа ключей хранилище очищается от записей, окно которых уже истекло. */
export const RATE_LIMITER_SWEEP_THRESHOLD = 1000;

/**
 * Скользящее окно по журналу отметок времени в памяти процесса.
 * Отклонённые запросы не записываются и не продлевают блокировку.
 * Подходит для одного экземпляра backend (раздел 19).
 */
export class SlidingWindowRateLimiter {
  private readonly entries = new Map<string, WindowEntry>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  consume(key: string, limit: number, windowMs: number): RateLimitDecision {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError('Rate limit must be a positive integer');
    }
    if (!Number.isFinite(windowMs) || windowMs < 1) {
      throw new RangeError('Rate limit window must be a positive number of milliseconds');
    }
    const current = this.now();
    if (this.entries.size > RATE_LIMITER_SWEEP_THRESHOLD) {
      this.sweep(current);
    }
    const previous = this.entries.get(key);
    const timestamps = (previous?.timestamps ?? []).filter(
      (timestamp) => current - timestamp < windowMs,
    );
    const oldest = timestamps[0];
    if (timestamps.length >= limit && oldest !== undefined) {
      const retryAfterMs = oldest + windowMs - current;
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
    }
    timestamps.push(current);
    this.entries.set(key, { timestamps, windowMs });
    return { allowed: true, remaining: Math.max(0, limit - timestamps.length) };
  }

  reset(): void {
    this.entries.clear();
  }

  private sweep(current: number): void {
    for (const [key, entry] of this.entries) {
      const newest = entry.timestamps[entry.timestamps.length - 1];
      if (newest === undefined || current - newest >= entry.windowMs) {
        this.entries.delete(key);
      }
    }
  }
}
