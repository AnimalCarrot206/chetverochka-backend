import { isUuid } from '../../common/uuid.js';

export function isValidIdempotencyKey(value: string | undefined): value is string {
  return value !== undefined && isUuid(value);
}
