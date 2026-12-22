import { ApiError } from '../../common/errors/api-error.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';

export function requireAdminActor(request: AuthenticatedRequest): string {
  if (request.user === undefined) {
    throw new ApiError(401, 'UNAUTHENTICATED');
  }
  if (request.user.role !== 'ADMIN') {
    throw new ApiError(403, 'FORBIDDEN');
  }
  return request.user.id;
}

export function adminTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}
