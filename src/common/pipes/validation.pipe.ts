import { ValidationPipe } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { ApiError } from '../errors/api-error.js';

export interface FieldValidationError {
  field: string;
  reason: string;
}

function flattenErrors(errors: readonly ValidationError[], parent = ''): FieldValidationError[] {
  const result: FieldValidationError[] = [];
  for (const error of errors) {
    const field = parent === '' ? error.property : `${parent}.${error.property}`;
    const constraints = error.constraints ?? {};
    for (const [key, message] of Object.entries(constraints)) {
      result.push({
        field,
        reason: key === 'whitelistValidation' ? 'Недопустимое поле' : message,
      });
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
    exceptionFactory: (errors: ValidationError[]) =>
      new ApiError(400, 'VALIDATION_ERROR', undefined, {
        details: { fields: flattenErrors(errors) },
      }),
  });
}
