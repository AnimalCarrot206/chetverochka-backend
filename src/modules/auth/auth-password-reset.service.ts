import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../../common/errors/api-error.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { MailerService } from '../../infrastructure/mail/mailer.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ActionTokenService } from './action-token.service.js';
import { normalizeEmail } from './email.js';
import { PasswordHasher } from './password-hasher.js';

@Injectable()
export class AuthPasswordResetService {
  private readonly logger = new Logger(AuthPasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly actionTokens: ActionTokenService,
    private readonly mailer: MailerService,
    private readonly audit: AuditService,
  ) {}

  async forgot(rawEmail: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, fullName: true, status: true, deletedAt: true },
    });
    if (user === null) {
      return;
    }
    if (user.deletedAt !== null || user.status === 'BLOCKED') {
      return;
    }

    const issued = await this.actionTokens.issue(user.id, 'RESET');
    await this.deliverSafely(() =>
      this.mailer.sendPasswordResetEmail({
        to: user.email,
        fullName: user.fullName,
        token: issued.token,
      }),
    );
  }

  async reset(
    rawToken: string,
    newPassword: string,
    traceId: string = randomUUID(),
  ): Promise<void> {
    if (rawToken.trim() === '') {
      throw new ApiError(400, 'VALIDATION_ERROR');
    }
    const passwordHash = await this.passwordHasher.hash(newPassword, 'newPassword');
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const consumed = await this.actionTokens.consume(rawToken, 'RESET', { tx, now });
      if (consumed === null) {
        throw new ApiError(400, 'VALIDATION_ERROR');
      }

      const user = await tx.user.findUnique({
        where: { id: consumed.userId },
        select: {
          id: true,
          role: true,
          status: true,
          verifiedAt: true,
          version: true,
          deletedAt: true,
        },
      });
      if (user === null) {
        throw new ApiError(400, 'VALIDATION_ERROR');
      }
      if (user.deletedAt !== null) {
        throw new ApiError(400, 'VALIDATION_ERROR');
      }

      const invitedAdmin =
        user.role === 'ADMIN' &&
        user.verifiedAt === null &&
        (user.status === 'UNVERIFIED' || user.status === 'PENDING');
      if (user.status !== 'ACTIVE' && !invitedAdmin) {
        throw new ApiError(403, 'FORBIDDEN');
      }

      const updated = await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          version: { increment: 1 },
          ...(invitedAdmin ? { status: 'ACTIVE', verifiedAt: now } : {}),
        },
        select: { version: true },
      });

      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await this.actionTokens.revokeAll(user.id, 'RESET', { tx, now });

      await this.audit.write(
        {
          actorId: user.id,
          entity: 'User',
          entityId: user.id,
          action: invitedAdmin ? 'admin.invite-accepted' : 'password.reset',
          changes: {
            status: invitedAdmin ? { from: user.status, to: 'ACTIVE' } : user.status,
            role: user.role,
            version: { from: user.version, to: updated.version },
          },
          traceId,
        },
        tx,
      );
    });
  }

  private async deliverSafely(send: () => Promise<boolean>): Promise<boolean> {
    try {
      return await send();
    } catch {
      this.logger.warn('Не удалось отправить письмо');
      return false;
    }
  }
}
