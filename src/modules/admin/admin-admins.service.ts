import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { MailerService } from '../../infrastructure/mail/mailer.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ActionTokenService } from '../auth/action-token.service.js';
import { normalizeEmail } from '../auth/email.js';
import { ADMIN_USER_SELECT, toAdminUserView, type AdminUserView } from './admin-user-view.js';
import type { InviteAdminDto } from './dto/admin.dto.js';

/** Невалидный Argon2id-префикс: вход до установки пароля невозможен. */
const INVITED_ADMIN_PASSWORD_PLACEHOLDER = '!invited-admin-password-not-set';

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class AdminAdminsService {
  private readonly logger = new Logger(AdminAdminsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly actionTokens: ActionTokenService,
    private readonly audit: AuditService,
    private readonly mailer: MailerService,
  ) {}

  async invite(dto: InviteAdminDto, actorId: string, traceId: string): Promise<AdminUserView> {
    const email = normalizeEmail(dto.email);
    const fullName = dto.fullName.trim();

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing !== null) {
      throw new ApiError(409, 'EMAIL_TAKEN');
    }

    let created: { user: AdminUserView; token: string };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email,
            passwordHash: INVITED_ADMIN_PASSWORD_PLACEHOLDER,
            fullName,
            role: 'ADMIN',
            status: 'PENDING',
          },
          select: ADMIN_USER_SELECT,
        });
        const issued = await this.actionTokens.issue(user.id, 'RESET', { tx });
        await this.audit.write(
          {
            actorId,
            entity: 'User',
            entityId: user.id,
            action: 'admin.invited',
            changes: {
              role: 'ADMIN',
              status: 'PENDING',
              version: user.version,
            },
            traceId,
          },
          tx,
        );
        return { user: toAdminUserView(user), token: issued.token };
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new ApiError(409, 'EMAIL_TAKEN');
      }
      throw error;
    }

    await this.deliverSafely(() =>
      this.mailer.sendAdminInviteEmail({
        to: email,
        fullName,
        token: created.token,
      }),
    );

    return created.user;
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
