import type { AccountStatus } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';

/** Возвращает ошибку входа/сессии для неактивного статуса пользователя или null для ACTIVE. */
export function accountStatusError(status: AccountStatus): ApiError | null {
  switch (status) {
    case 'ACTIVE':
      return null;
    case 'UNVERIFIED':
      return new ApiError(403, 'EMAIL_UNVERIFIED');
    case 'PENDING':
      return new ApiError(403, 'ACCOUNT_PENDING');
    case 'REJECTED':
      return new ApiError(403, 'FORBIDDEN');
    case 'BLOCKED':
      return new ApiError(403, 'ACCOUNT_BLOCKED');
  }
}
