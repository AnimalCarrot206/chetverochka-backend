import { Prisma } from '../generated/prisma/client.js';
import { ApiError } from './errors/api-error.js';
import type { PrismaService } from '../infrastructure/prisma/prisma.service.js';

const MAX_TX_ATTEMPTS = 3;
const SERIALIZATION_CODES = new Set(['P2034', '40001', '40P01']);

function collectCodes(value: unknown, depth: number, result: string[]): void {
  if (depth > 5 || typeof value !== 'object' || value === null) {
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.code === 'string') {
    result.push(record.code);
  }
  if (typeof record.originalCode === 'string') {
    result.push(record.originalCode);
  }
  collectCodes(record.cause, depth + 1, result);
  collectCodes(record.meta, depth + 1, result);
}

const SERIALIZATION_PATTERN =
  /could not serialize access|TransactionWriteConflict|40001|40P01|P2034/i;

export function isSerializationFailure(error: unknown): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    SERIALIZATION_CODES.has(error.code)
  ) {
    return true;
  }
  const codes: string[] = [];
  collectCodes(error, 0, codes);
  if (codes.some((code) => SERIALIZATION_CODES.has(code))) {
    return true;
  }
  if (error instanceof Error && SERIALIZATION_PATTERN.test(error.message)) {
    return true;
  }
  return false;
}

/**
 * Выполняет интерактивную транзакцию в Serializable и повторяет её при конфликте
 * сериализации до трёх раз. После исчерпания попыток возвращает 409 VERSION_CONFLICT.
 */
export async function runSerializableTransaction<T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt += 1) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 15000,
      });
    } catch (error) {
      if (!isSerializationFailure(error)) {
        throw error;
      }
      if (attempt === MAX_TX_ATTEMPTS) {
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          'Не удалось выполнить операцию из-за конфликта транзакций',
        );
      }
    }
  }
  throw new ApiError(
    409,
    'VERSION_CONFLICT',
    'Не удалось выполнить операцию из-за конфликта транзакций',
  );
}
