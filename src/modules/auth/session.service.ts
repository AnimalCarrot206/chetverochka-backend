import { Inject, Injectable } from '@nestjs/common';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { DbClient } from './db-client.js';
import { generateOpaqueToken, sha256Hex } from './token-hash.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SessionOptions {
  now?: Date;
  tx?: DbClient;
}

export interface RevokeAllSessionsOptions extends SessionOptions {
  exceptSessionId?: string;
}

export interface IssuedSession {
  sessionId: string;
  /** Открытое значение refresh-токена. В БД хранится только его SHA-256 хеш. */
  refreshToken: string;
  expiresAt: Date;
}

export interface RotatedSession extends IssuedSession {
  userId: string;
}

/**
 * Сессии по refresh-токену (таблица Session). Refresh — непрозрачный случайный токен
 * на REFRESH_TTL_SECONDS (по умолчанию 7 дней), в БД хранится только его хеш.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Pick<AppEnv, 'refreshTtlSeconds'>,
  ) {}

  async create(userId: string, options: SessionOptions = {}): Promise<IssuedSession> {
    const now = options.now ?? new Date();
    const db = options.tx ?? this.prisma;
    const refreshToken = generateOpaqueToken();
    const expiresAt = this.expiryFrom(now);
    const created = await db.session.create({
      data: { userId, refreshHash: sha256Hex(refreshToken), expiresAt },
      select: { id: true },
    });
    return { sessionId: created.id, refreshToken, expiresAt };
  }

  /**
   * Атомарно ротирует сессию: в одной транзакции старый хеш заменяется новым, поэтому
   * повторный вызов со старым токеном ничего не находит, а два одновременных вызова
   * с одним токеном не могут оба завершиться успехом. Срок действия нового токена
   * отсчитывается от момента ротации.
   */
  async rotate(refreshToken: string, options: SessionOptions = {}): Promise<RotatedSession | null> {
    if (refreshToken.trim() === '') {
      return null;
    }
    const now = options.now ?? new Date();
    const run = (tx: DbClient): Promise<RotatedSession | null> =>
      this.rotateWithClient(refreshToken, tx, now);
    return options.tx === undefined ? this.prisma.$transaction(run) : run(options.tx);
  }

  /** Отзывает сессию по refresh-токену (выход). Возвращает true, если активная сессия была отозвана. */
  async revokeByToken(refreshToken: string, options: SessionOptions = {}): Promise<boolean> {
    if (refreshToken.trim() === '') {
      return false;
    }
    const now = options.now ?? new Date();
    const db = options.tx ?? this.prisma;
    const result = await db.session.updateMany({
      where: { refreshHash: sha256Hex(refreshToken), revokedAt: null },
      data: { revokedAt: now },
    });
    return result.count === 1;
  }

  /** Отзывает все активные сессии пользователя (блокировка, смена или сброс пароля). */
  async revokeAllForUser(userId: string, options: RevokeAllSessionsOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const db = options.tx ?? this.prisma;
    const exceptSessionId = options.exceptSessionId;
    const result = await db.session.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptSessionId === undefined ? {} : { id: { not: exceptSessionId } }),
      },
      data: { revokedAt: now },
    });
    return result.count;
  }

  /** Проверяет, что сессия существует, не отозвана и не истекла (для проверки sid из access-токена). */
  async isActive(sessionId: string, now: Date = new Date()): Promise<boolean> {
    if (!UUID_PATTERN.test(sessionId)) {
      return false;
    }
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { revokedAt: true, expiresAt: true },
    });
    if (session === null) {
      return false;
    }
    return session.revokedAt === null && session.expiresAt > now;
  }

  private expiryFrom(now: Date): Date {
    return new Date(now.getTime() + this.env.refreshTtlSeconds * 1000);
  }

  private async rotateWithClient(
    refreshToken: string,
    tx: DbClient,
    now: Date,
  ): Promise<RotatedSession | null> {
    const currentHash = sha256Hex(refreshToken);
    const session = await tx.session.findUnique({
      where: { refreshHash: currentHash },
      select: { id: true, userId: true, revokedAt: true, expiresAt: true },
    });
    if (session === null) {
      return null;
    }
    if (session.revokedAt !== null || session.expiresAt <= now) {
      return null;
    }
    const nextToken = generateOpaqueToken();
    const expiresAt = this.expiryFrom(now);
    const updated = await tx.session.updateMany({
      where: { id: session.id, refreshHash: currentHash, revokedAt: null, expiresAt: { gt: now } },
      data: { refreshHash: sha256Hex(nextToken), expiresAt },
    });
    if (updated.count !== 1) {
      return null;
    }
    return { sessionId: session.id, userId: session.userId, refreshToken: nextToken, expiresAt };
  }
}
