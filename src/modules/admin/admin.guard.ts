import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { ApiError } from '../../common/errors/api-error.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.user === undefined) {
      throw new ApiError(401, 'UNAUTHENTICATED');
    }
    if (request.user.role !== 'ADMIN') {
      throw new ApiError(403, 'FORBIDDEN');
    }
    return true;
  }
}
