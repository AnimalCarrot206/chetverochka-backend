import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { IncomingHttpHeaders } from 'node:http';
import { APP_ENV, type AppEnv } from '../../../config/env.js';
import { ApiError } from '../../../common/errors/api-error.js';

type CsrfHeaders = Pick<IncomingHttpHeaders, 'origin' | 'x-csrf-guard'>;

/** Проверяет точный Origin и заголовок X-CSRF-Guard: 1 для refresh/logout. */
export function isCsrfRequestValid(headers: CsrfHeaders, appOrigin: string): boolean {
  return headers.origin === appOrigin && headers['x-csrf-guard'] === '1';
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(@Inject(APP_ENV) private readonly env: Pick<AppEnv, 'appOrigin'>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: CsrfHeaders }>();
    if (!isCsrfRequestValid(request.headers, this.env.appOrigin)) {
      throw new ApiError(403, 'FORBIDDEN');
    }
    return true;
  }
}
