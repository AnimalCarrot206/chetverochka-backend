import { Injectable } from '@nestjs/common';
import type { TokenPurpose } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { DbClient } from './db-client.js';
import { generateOpaqueToken, sha256Hex } from './token-hash.js';

/** Срок действия ссылки подтверждения email — 24 часа. */
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
/** Срок действия ссылки сброса пароля и установки пароля приглашённым администратором — 30 минут. */
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export function actionTokenTtlMs(purpose: TokenPurpose): number {
  return purpose === 'VERIFY' ? VERIFY_TOKEN_TTL_MS : RESET_TOKEN_TTL_MS;
}

export interface ActionTokenOptions {
  now?: Date;
  tx?: DbClient;
}

export interface IssuedActionToken {
  id: string;
  /** Открытое значение токена. Возвращается вызывающему только один раз и в БД не хранится. */
  token: string;
  expiresAt: Date;
}

export interface ConsumedActionToken {
  userId: string;
}

/**
 * Одноразовые токены подтверждения email и сброса пароля (таблица ActionToken).
 * В БД хранится только SHA-256 хеш открытого значения; выдача нового токена того же
 * пользователя и назначения отменяет все прежние неиспользованные.
 */
@Injectable()
export class ActionTokenService {
  constructor(private readonly prisma: PrismaService) {}

  async issue(
    userId: string,
    purpose: TokenPurpose,
    options: ActionTokenOptions = {},
  ): Promise<IssuedActionToken> {
    const now = options.now ?? new Date();
    const token = generateOpaqueToken();
    const tokenHash = sha256Hex(token);
    const expiresAt = new Date(now.getTime() + actionTokenTtlMs(purpose));

    const run = async (tx: DbClient): Promise<IssuedActionToken> => {
      await tx.actionToken.updateMany({
        where: { userId, purpose, usedAt: null },
        data: { usedAt: now },
      });
      const created = await tx.actionToken.create({
        data: { userId, purpose, tokenHash, expiresAt },
        select: { id: true },
      });
      return { id: created.id, token, expiresAt };
    };

    return options.tx === undefined ? this.prisma.$transaction(run) : run(options.tx);
  }

  /**
   * Атомарно погашает токен: отметка usedAt ставится условным updateMany по usedAt IS NULL
   * и неистёкшему сроку, поэтому два одновременных вызова не могут оба завершиться успехом.
   * Возвращает null для неизвестного, просроченного, уже использованного или чужого по назначению токена.
   */
  async consume(
    rawToken: string,
    purpose: TokenPurpose,
    options: ActionTokenOptions = {},
  ): Promise<ConsumedActionToken | null> {
    if (rawToken.trim() === '') {
      return null;
    }
    const now = options.now ?? new Date();
    const tokenHash = sha256Hex(rawToken);

    const run = async (tx: DbClient): Promise<ConsumedActionToken | null> => {
      const record = await tx.actionToken.findUnique({
        where: { tokenHash },
        select: { id: true, userId: true, purpose: true, usedAt: true, expiresAt: true },
      });
      if (record === null) {
        return null;
      }
      if (record.purpose !== purpose || record.usedAt !== null || record.expiresAt <= now) {
        return null;
      }
      const updated = await tx.actionToken.updateMany({
        where: { id: record.id, purpose, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (updated.count !== 1) {
        return null;
      }
      return { userId: record.userId };
    };

    return options.tx === undefined ? this.prisma.$transaction(run) : run(options.tx);
  }

  /** Отменяет все неиспользованные токены пользователя указанного назначения. */
  async revokeAll(
    userId: string,
    purpose: TokenPurpose,
    options: ActionTokenOptions = {},
  ): Promise<number> {
    const now = options.now ?? new Date();
    const db = options.tx ?? this.prisma;
    const result = await db.actionToken.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: now },
    });
    return result.count;
  }
}
