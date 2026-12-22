import { ApiError } from './errors/api-error.js';

export interface FieldError {
  field: string;
  reason: string;
}

export function validationError(field: string, reason: string): ApiError {
  return new ApiError(400, 'VALIDATION_ERROR', undefined, {
    details: { fields: [{ field, reason }] },
  });
}

export function isoDateWithZone(): RegExp {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
}

export const MONEY_INPUT_PATTERN = /^\d{1,14}(\.\d{1,2})?$/;
