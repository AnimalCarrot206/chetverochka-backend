import {
  parseRefreshCookie,
  serializeClearedRefreshCookie,
  serializeRefreshCookie,
} from './refresh-cookie.js';

describe('refresh cookie helpers', () => {
  it('parses refreshToken among other cookies and ignores malformed pairs', () => {
    expect(parseRefreshCookie('theme=dark; refreshToken=abc_DEF-123; other=1')).toBe('abc_DEF-123');
    expect(parseRefreshCookie(' refreshToken = encoded%2Bvalue ')).toBe('encoded+value');
    expect(parseRefreshCookie('refreshToken=bad%zz')).toBe('bad%zz');
  });

  it('returns null for missing, empty or malformed cookie headers', () => {
    expect(parseRefreshCookie(undefined)).toBeNull();
    expect(parseRefreshCookie('')).toBeNull();
    expect(parseRefreshCookie('theme=dark; other=1')).toBeNull();
    expect(parseRefreshCookie('refreshToken=')).toBeNull();
    expect(parseRefreshCookie('refreshToken=; theme=dark')).toBeNull();
    expect(parseRefreshCookie('broken-pair')).toBeNull();
  });

  it('serializes refresh cookie with required attributes and optional Secure', () => {
    const insecure = serializeRefreshCookie('token_1', {
      cookieSecure: false,
      refreshTtlSeconds: 604_800,
    });
    expect(insecure).toBe(
      'refreshToken=token_1; Max-Age=604800; Path=/api/auth; HttpOnly; SameSite=Strict',
    );
    expect(insecure).not.toContain('Domain=');
    expect(insecure).not.toContain('Secure');

    const secure = serializeRefreshCookie('token_1', {
      cookieSecure: true,
      refreshTtlSeconds: 604_800,
    });
    expect(secure).toContain('; Secure');
  });

  it('clears cookie with Max-Age=0 and the same Path', () => {
    expect(serializeClearedRefreshCookie({ cookieSecure: false })).toBe(
      'refreshToken=; Max-Age=0; Path=/api/auth; HttpOnly; SameSite=Strict',
    );
    const secure = serializeClearedRefreshCookie({ cookieSecure: true });
    expect(secure).toContain('Max-Age=0');
    expect(secure).toContain('Path=/api/auth');
    expect(secure).toContain('; Secure');
  });
});
