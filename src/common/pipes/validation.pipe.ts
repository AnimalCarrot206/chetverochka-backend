import { ValidationPipe } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { ApiError } from '../errors/api-error.js';

export interface FieldValidationError {
  field: string;
  reason: string;
}

function hasWhitelistViolation(errors: readonly ValidationError[]): boolean {
  return errors.some(
    (error) =>
      error.constraints?.whitelistValidation !== undefined ||
      (error.children !== undefined && hasWhitelistViolation(error.children)),
  );
}

function flattenErrors(errors: readonly ValidationError[], parent = ''): FieldValidationError[] {
  const result: FieldValidationError[] = [];
  for (const error of errors) {
    const field = parent === '' ? error.property : `${parent}.${error.property}`;
    const constraints = error.constraints ?? {};
    for (const [key, message] of Object.entries(constraints)) {
      if (key === 'whitelistValidation') {
        continue;
      }
      result.push({ field, reason: message });
    }
    if (error.children !== undefined && error.children.length > 0) {
      result.push(...flattenErrors(error.children, field));
    }
  }
  return result;
}

export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    stopAtFirstError: false,
    exceptionFactory: (errors: ValidationError[]) => {
      // Лишние поля отклоняются без отражения их имён и значений в ответе и журналах.
      if (hasWhitelistViolation(errors)) {
        return new ApiError(400, 'VALIDATION_ERROR');
      }
      return new ApiError(400, 'VALIDATION_ERROR', undefined, {
        details: { fields: flattenErrors(errors) },
      });
    },
  });
}
