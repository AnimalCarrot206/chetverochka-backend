import type { AppEnv } from '../../config/env.js';

export const REFRESH_COOKIE_NAME = 'refreshToken';
export const REFRESH_COOKIE_PATH = '/api/auth';

type RefreshCookieConfig = Pick<AppEnv, 'cookieSecure' | 'refreshTtlSeconds'>;
type ClearCookieConfig = Pick<AppEnv, 'cookieSecure'>;

function cookieAttributes(httpOnly: boolean): string[] {
  return [`Path=${REFRESH_COOKIE_PATH}`, ...(httpOnly ? ['HttpOnly'] : []), 'SameSite=Strict'];
}

/** Собирает Set-Cookie для refresh-токена без Domain; Secure зависит от COOKIE_SECURE. */
export function serializeRefreshCookie(value: string, config: RefreshCookieConfig): string {
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(value)}`,
    `Max-Age=${config.refreshTtlSeconds}`,
    ...cookieAttributes(true),
  ];
  if (config.cookieSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/** Собирает Set-Cookie для очистки refresh-cookie с тем же Path. */
export function serializeClearedRefreshCookie(config: ClearCookieConfig): string {
  const parts = [`${REFRESH_COOKIE_NAME}=`, 'Max-Age=0', ...cookieAttributes(true)];
  if (config.cookieSecure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/** Извлекает refreshToken из заголовка Cookie; возвращает null для отсутствующего или пустого значения. */
export function parseRefreshCookie(cookieHeader: string | undefined): string | null {
  if (cookieHeader === undefined || cookieHeader.trim() === '') {
    return null;
  }
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    if (name !== REFRESH_COOKIE_NAME) {
      continue;
    }
    const rawValue = part.slice(separator + 1).trim();
    if (rawValue === '') {
      return null;
    }
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}
