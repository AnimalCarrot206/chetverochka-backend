import { SetMetadata, type CustomDecorator } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'chetverochka:rate-limit';

/**
 * ip — лимит по IP-адресу клиента.
 * ip-email — лимит по паре IP + нормализованный email из тела запроса (если email нет, только IP).
 */
export type RateLimitScope = 'ip' | 'ip-email';

export interface RateLimitOptions {
  name: string;
  limit: number;
  windowMs: number;
  scope?: RateLimitScope;
}

/** Навешивает на обработчик лимит запросов; проверяется RateLimitGuard. */
export function RateLimit(options: RateLimitOptions): CustomDecorator {
  return SetMetadata(RATE_LIMIT_KEY, options);
}
