import type { ExecutionContext } from '@nestjs/common';
import { ApiError } from '../../../common/errors/api-error.js';
import { CsrfGuard, isCsrfRequestValid } from './csrf.guard.js';

const ORIGIN = 'http://localhost:8080';

function createContext(headers: Record<string, string | string[] | undefined>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
}

describe('CSRF origin check', () => {
  it('accepts only exact APP_ORIGIN and X-CSRF-Guard: 1', () => {
    expect(isCsrfRequestValid({ origin: ORIGIN, 'x-csrf-guard': '1' }, ORIGIN)).toBe(true);
    expect(isCsrfRequestValid({ origin: `${ORIGIN}/`, 'x-csrf-guard': '1' }, ORIGIN)).toBe(false);
    expect(
      isCsrfRequestValid({ origin: 'https://localhost:8080', 'x-csrf-guard': '1' }, ORIGIN),
    ).toBe(false);
    expect(isCsrfRequestValid({ origin: 'http://evil.example', 'x-csrf-guard': '1' }, ORIGIN)).toBe(
      false,
    );
    expect(isCsrfRequestValid({ 'x-csrf-guard': '1' }, ORIGIN)).toBe(false);
    expect(isCsrfRequestValid({ origin: ORIGIN, 'x-csrf-guard': undefined }, ORIGIN)).toBe(false);
    expect(isCsrfRequestValid({ origin: ORIGIN, 'x-csrf-guard': 'true' }, ORIGIN)).toBe(false);
    expect(isCsrfRequestValid({ origin: ORIGIN, 'x-csrf-guard': ['1'] }, ORIGIN)).toBe(false);
  });

  it('allows valid requests and throws 403 FORBIDDEN otherwise', () => {
    const guard = new CsrfGuard({ appOrigin: ORIGIN });
    expect(guard.canActivate(createContext({ origin: ORIGIN, 'x-csrf-guard': '1' }))).toBe(true);

    let caught: unknown;
    try {
      guard.canActivate(createContext({ origin: 'http://evil.example', 'x-csrf-guard': '1' }));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    expect(apiError.getStatus()).toBe(403);
    expect(apiError.getResponse()).toMatchObject({ code: 'FORBIDDEN' });
  });
});
