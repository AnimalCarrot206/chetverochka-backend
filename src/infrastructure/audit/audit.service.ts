import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** JSON-объект с фактами изменения: статусы, версии, роли, причины. Без секретов и тел запросов. */
export type AuditChanges = Prisma.InputJsonObject;
export type AuditDb = Prisma.TransactionClient;

export interface AuditEntry {
  actorId: string | null;
  entity: string;
  entityId: string;
  action: string;
  changes: AuditChanges;
  traceId: string;
}

const SENSITIVE_KEY_PARTS = [
  'password',
  'token',
  'secret',
  'hash',
  'cookie',
  'authorization',
  'csrf',
] as const;

function isSensitiveAuditKey(key: string): boolean {
  const normalized = key.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
  return SENSITIVE_KEY_PARTS.some((part) => normalized.includes(part));
}

function findSensitiveKey(value: unknown, path: string): string | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of (value as readonly unknown[]).entries()) {
      const found = findSensitiveKey(item, `${path}[${index}]`);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveAuditKey(key)) {
      return `${path}.${key}`;
    }
    const found = findSensitiveKey(nested, `${path}.${key}`);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/**
 * Запрещает класть в AuditLog.changes поля с секретами (пароли, токены, хеши, cookie, заголовки
 * авторизации). В тексте ошибки только путь к полю, без значения.
 */
export function assertAuditChangesSafe(changes: AuditChanges): void {
  const sensitivePath = findSensitiveKey(changes, 'changes');
  if (sensitivePath !== null) {
    throw new Error(`Audit changes must not contain sensitive fields: ${sensitivePath}`);
  }
}

export function assertAuditEntry(entry: AuditEntry): void {
  const required: readonly (keyof Pick<
    AuditEntry,
    'entity' | 'entityId' | 'action' | 'traceId'
  >)[] = ['entity', 'entityId', 'action', 'traceId'];
  for (const field of required) {
    if (entry[field].trim() === '') {
      throw new Error(`Audit entry field "${field}" must be a non-empty string`);
    }
  }
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Пишет запись в AuditLog. Чтобы запись была в той же транзакции, где меняются данные,
   * передайте клиент транзакции вторым аргументом: `audit.write(entry, tx)`.
   * Без второго аргумента запись выполняется через корневой PrismaService.
   */
  async write(entry: AuditEntry, db: AuditDb = this.prisma): Promise<void> {
    assertAuditEntry(entry);
    assertAuditChangesSafe(entry.changes);
    await db.auditLog.create({
      data: {
        actorId: entry.actorId,
        entity: entry.entity,
        entityId: entry.entityId,
        action: entry.action,
        changes: entry.changes,
        traceId: entry.traceId,
      },
    });
  }
}
