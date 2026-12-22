import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../errors/api-error.js';
import {
  RATE_LIMIT_KEY,
  type RateLimitOptions,
  type RateLimitScope,
} from '../decorators/rate-limit.decorator.js';
import { SlidingWindowRateLimiter } from './sliding-window-rate-limiter.js';

export interface RateLimitRequest {
  ip?: string;
  socket?: { remoteAddress?: string };
  body?: unknown;
}

function normalizeIp(value: string): string {
  const normalized = value.trim().toLowerCase();
  return normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
}

function normalizeEmailForKey(value: string): string {
  return value.trim().toLowerCase();
}

function extractEmail(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const candidate = (body as Record<string, unknown>).email;
  if (typeof candidate !== 'string') {
    return null;
  }
  const normalized = normalizeEmailForKey(candidate);
  return normalized === '' ? null : normalized;
}

export function buildRateLimitKey(
  options: Pick<RateLimitOptions, 'name' | 'scope'>,
  request: RateLimitRequest,
): string {
  const ip = normalizeIp(request.ip ?? request.socket?.remoteAddress ?? 'unknown');
  const scope: RateLimitScope = options.scope ?? 'ip-email';
  if (scope === 'ip') {
    return `${options.name}:ip:${ip}`;
  }
  const email = extractEmail(request.body);
  return email === null ? `${options.name}:ip:${ip}` : `${options.name}:ip-email:${ip}:${email}`;
}

/**
 * Применяет лимит из @RateLimit к запросу. При превышении бросает ApiError 429 RATE_LIMITED
 * с retryAfterSeconds; AllExceptionsFilter превращает его в заголовок Retry-After.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly limiter = new SlidingWindowRateLimiter();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (options === undefined) {
      return true;
    }
    const request = context.switchToHttp().getRequest<RateLimitRequest>();
    const decision = this.limiter.consume(
      buildRateLimitKey(options, request),
      options.limit,
      options.windowMs,
    );
    if (!decision.allowed) {
      throw new ApiError(429, 'RATE_LIMITED', undefined, {
        retryAfterSeconds: decision.retryAfterSeconds,
      });
    }
    return true;
  }
}
