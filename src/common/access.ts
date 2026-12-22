import type { Role } from '../generated/prisma/client.js';
import type { AuthenticatedRequest } from '../modules/auth/authenticated-request.js';
import { ApiError } from './errors/api-error.js';

export function assertRole(role: Role, allowed: readonly Role[]): void {
  if (!allowed.includes(role)) {
    throw new ApiError(403, 'FORBIDDEN');
  }
}

export function requireActor(
  request: AuthenticatedRequest,
  allowed: readonly Role[],
): { id: string; role: Role } {
  if (request.user === undefined) {
    throw new ApiError(401, 'UNAUTHENTICATED');
  }
  assertRole(request.user.role, allowed);
  return { id: request.user.id, role: request.user.role };
}
