import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { ApiError } from '../../common/errors/api-error.js';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Параметры Argon2id, совпадающие с seed и рекомендациями OWASP для интерактивного входа. */
export const PASSWORD_HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * Проверяет политику пароля. Пароль не обрезается и не нормализуется: пробелы значимы.
 * Возвращает причину отказа на русском или null, если пароль допустим.
 */
export function getPasswordPolicyViolation(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Пароль должен содержать не менее ${PASSWORD_MIN_LENGTH} символов`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Пароль должен содержать не более ${PASSWORD_MAX_LENGTH} символов`;
  }
  return null;
}

@Injectable()
export class PasswordHasher {
  assertPolicy(password: string, field = 'password'): void {
    const violation = getPasswordPolicyViolation(password);
    if (violation !== null) {
      throw new ApiError(400, 'VALIDATION_ERROR', undefined, {
        details: { fields: [{ field, reason: violation }] },
      });
    }
  }

  async hash(password: string, field = 'password'): Promise<string> {
    this.assertPolicy(password, field);
    return argon2.hash(password, PASSWORD_HASH_OPTIONS);
  }

  /**
   * Сверяет пароль с хешем. Никогда не бросает исключение: при неверном пароле,
   * повреждённом хеше или хеше другого алгоритма возвращает false.
   */
  async verify(hash: string, password: string): Promise<boolean> {
    if (!hash.startsWith('$argon2id$')) {
      return false;
    }
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }
}
