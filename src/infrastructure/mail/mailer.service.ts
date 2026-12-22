import { Inject, Injectable, Logger } from '@nestjs/common';
import type { SendMailOptions } from 'nodemailer';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { describeMailFailure } from './mail-error.js';
import {
  buildAccountBlockedMail,
  buildAdminInviteMail,
  buildAdminPrivilegedVerifiedMail,
  buildPasswordResetMail,
  buildRegistrationApprovedMail,
  buildRegistrationRejectedMail,
  buildVerificationMail,
  type MailKind,
  type MailMessage,
} from './mail-templates.js';

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

/** Минимальный интерфейс транспорта nodemailer, чтобы подменять его в unit-тестах. */
export interface MailTransport {
  sendMail(mail: SendMailOptions): Promise<unknown>;
}

export interface VerificationMailParams {
  to: string;
  fullName: string;
  token: string;
}

export interface RegistrationRejectedMailParams {
  to: string;
  fullName: string;
  reason: string;
}

export interface AccountBlockedMailParams {
  to: string;
  fullName: string;
  reason: string;
}

export interface AdminPrivilegedVerifiedMailParams {
  to: string;
  adminFullName: string;
  applicantFullName: string;
  applicantEmail: string;
  applicantRole: string;
}

/**
 * Отправка писем через локальный SMTP (Mailpit) без auth и TLS.
 * Сбой SMTP не роняет вызывающий запрос и не откатывает данные: метод возвращает false,
 * а в журнал пишется только безопасная техническая проекция ошибки без содержимого письма.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);

  constructor(
    @Inject(APP_ENV)
    private readonly env: Pick<AppEnv, 'appOrigin' | 'smtpHost' | 'smtpPort' | 'mailFrom'>,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
  ) {}

  sendVerificationEmail(params: VerificationMailParams): Promise<boolean> {
    return this.deliver(
      'verify',
      buildVerificationMail({ ...params, appOrigin: this.env.appOrigin }),
    );
  }

  sendPasswordResetEmail(params: VerificationMailParams): Promise<boolean> {
    return this.deliver(
      'reset',
      buildPasswordResetMail({ ...params, appOrigin: this.env.appOrigin }),
    );
  }

  sendAdminInviteEmail(params: VerificationMailParams): Promise<boolean> {
    return this.deliver(
      'admin-invite',
      buildAdminInviteMail({ ...params, appOrigin: this.env.appOrigin }),
    );
  }

  sendRegistrationApprovedEmail(params: { to: string; fullName: string }): Promise<boolean> {
    return this.deliver('approved', buildRegistrationApprovedMail(params));
  }

  sendRegistrationRejectedEmail(params: RegistrationRejectedMailParams): Promise<boolean> {
    return this.deliver('rejected', buildRegistrationRejectedMail(params));
  }

  sendAccountBlockedEmail(params: AccountBlockedMailParams): Promise<boolean> {
    return this.deliver('blocked', buildAccountBlockedMail(params));
  }

  sendAdminPrivilegedVerifiedEmail(params: AdminPrivilegedVerifiedMailParams): Promise<boolean> {
    return this.deliver('admin-privileged-verified', buildAdminPrivilegedVerifiedMail(params));
  }

  private async deliver(kind: MailKind, message: MailMessage): Promise<boolean> {
    try {
      await this.transport.sendMail({
        from: this.env.mailFrom,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return true;
    } catch (error: unknown) {
      this.logger.warn(
        describeMailFailure(kind, this.env.smtpHost, this.env.smtpPort, error),
        'Не удалось отправить письмо',
      );
      return false;
    }
  }
}
