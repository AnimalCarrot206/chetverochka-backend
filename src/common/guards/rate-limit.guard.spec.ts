import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RateLimit } from '../decorators/rate-limit.decorator.js';
import { ApiError } from '../errors/api-error.js';
import { RateLimitGuard, buildRateLimitKey, type RateLimitRequest } from './rate-limit.guard.js';
import { SlidingWindowRateLimiter } from './sliding-window-rate-limiter.js';

class LimitedController {
  @RateLimit({ name: 'auth-login', limit: 3, windowMs: 60_000, scope: 'ip-email' })
  login(): string {
    return 'ok';
  }
}

class OpenController {
  open(): string {
    return 'ok';
  }
}

type ControllerClass = abstract new (...args: never[]) => unknown;

function handlerOf(controller: ControllerClass, name: string): () => string {
  const prototype: unknown = controller.prototype;
  if (typeof prototype !== 'object' || prototype === null) {
    throw new Error('Controller prototype is not an object');
  }
  const handler: unknown = Reflect.get(prototype, name);
  if (typeof handler !== 'function') {
    throw new Error(`Handler ${name} is not a function`);
  }
  return handler as () => string;
}

function createContext(
  controller: ControllerClass,
  handlerName: string,
  request: RateLimitRequest,
): ExecutionContext {
  return {
    getHandler: () => handlerOf(controller, handlerName),
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function limitedContext(request: RateLimitRequest): ExecutionContext {
  return createContext(LimitedController, 'login', request);
}

describe('RateLimitGuard', () => {
  const reflector = new Reflector();

  it('allows requests up to the limit and then throws 429 RATE_LIMITED', () => {
    const guard = new RateLimitGuard(reflector);
    const context = limitedContext({
      ip: '127.0.0.1',
      body: { email: 'User@Example.com' },
    });

    expect(guard.canActivate(context)).toBe(true);
    expect(guard.canActivate(context)).toBe(true);
    expect(guard.canActivate(context)).toBe(true);

    let caught: unknown;
    try {
      guard.canActivate(context);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    expect(apiError.getStatus()).toBe(429);
    const payload: unknown = apiError.getResponse();
    expect(payload).toMatchObject({ code: 'RATE_LIMITED' });
    const retryAfter = (payload as { retryAfterSeconds?: number }).retryAfterSeconds;
    expect(retryAfter).toBeGreaterThanOrEqual(59);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it('skips handlers without @RateLimit', () => {
    const guard = new RateLimitGuard(reflector);
    const context = createContext(OpenController, 'open', {
      ip: '127.0.0.1',
    });
    for (let index = 0; index < 10; index += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }
  });

  it('shares the bucket for differently cased and spaced emails and separates IPs', () => {
    const guard = new RateLimitGuard(reflector);
    const first = limitedContext({ ip: '127.0.0.1', body: { email: '  User@Example.com ' } });
    const same = limitedContext({ ip: '127.0.0.1', body: { email: 'user@example.com' } });
    const anotherEmail = limitedContext({ ip: '127.0.0.1', body: { email: 'other@example.com' } });
    const anotherIp = limitedContext({ ip: '10.0.0.2', body: { email: 'user@example.com' } });

    expect(guard.canActivate(first)).toBe(true);
    expect(guard.canActivate(same)).toBe(true);
    expect(guard.canActivate(same)).toBe(true);
    expect(() => guard.canActivate(same)).toThrow(ApiError);
    expect(guard.canActivate(anotherEmail)).toBe(true);
    expect(guard.canActivate(anotherIp)).toBe(true);
  });

  it('builds ip and ip-email keys and falls back to ip when email is missing', () => {
    expect(buildRateLimitKey({ name: 'auth-login' }, { ip: '::FFFF:127.0.0.1', body: {} })).toBe(
      'auth-login:ip:127.0.0.1',
    );
    expect(
      buildRateLimitKey(
        { name: 'auth-forgot', scope: 'ip-email' },
        { ip: '127.0.0.1', body: { email: ' Buyer@Example.COM ' } },
      ),
    ).toBe('auth-forgot:ip-email:127.0.0.1:buyer@example.com');
    expect(
      buildRateLimitKey(
        { name: 'plain', scope: 'ip' },
        { ip: '127.0.0.1', body: { email: 'buyer@example.com' } },
      ),
    ).toBe('plain:ip:127.0.0.1');
    expect(buildRateLimitKey({ name: 'auth-login' }, { body: { email: 42 } })).toBe(
      'auth-login:ip:unknown',
    );
    expect(
      buildRateLimitKey({ name: 'auth-login' }, { socket: { remoteAddress: '10.0.0.7' } }),
    ).toBe('auth-login:ip:10.0.0.7');
  });
});

describe('SlidingWindowRateLimiter', () => {
  it('frees capacity after the window and does not extend the block on rejected calls', () => {
    let current = 0;
    const limiter = new SlidingWindowRateLimiter(() => current);

    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: true, remaining: 1 });
    current = 400;
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: true, remaining: 0 });
    current = 500;
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    current = 999;
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    current = 1000;
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: true, remaining: 0 });
    current = 1400;
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: true, remaining: 0 });
    current = 1500;
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    current = 2000;
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: true, remaining: 0 });

    expect(limiter.consume('other-key', 1, 1000)).toEqual({ allowed: true, remaining: 0 });
    expect(limiter.consume('other-key', 1, 1000)).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
    });

    limiter.reset();
    expect(limiter.consume('key', 2, 1000)).toEqual({ allowed: true, remaining: 1 });
  });

  it('rejects invalid limits and windows', () => {
    const limiter = new SlidingWindowRateLimiter(() => 0);
    expect(() => limiter.consume('key', 0, 1000)).toThrow(RangeError);
    expect(() => limiter.consume('key', 1.5, 1000)).toThrow(RangeError);
    expect(() => limiter.consume('key', 1, 0)).toThrow(RangeError);
  });
});
