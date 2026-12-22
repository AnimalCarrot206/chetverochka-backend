import { Logger, type LoggerService } from '@nestjs/common';
import type { SendMailOptions } from 'nodemailer';
import type { AppEnv } from '../../config/env.js';
import { describeMailFailure } from './mail-error.js';
import { MailerService, type MailTransport } from './mailer.service.js';

const APP_ORIGIN = 'http://localhost:8080';
const MAIL_TO = 'buyer@chetverochka.test';
const TOKEN = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v';
const FULL_NAME = 'Иван <b>Тестов</b> & "коллеги"';

const ENV: Pick<AppEnv, 'appOrigin' | 'smtpHost' | 'smtpPort' | 'mailFrom'> = {
  appOrigin: APP_ORIGIN,
  smtpHost: 'mailpit',
  smtpPort: 1025,
  mailFrom: 'no-reply@chetverochka.test',
};

function createCapturingService(): { service: MailerService; sent: SendMailOptions[] } {
  const sent: SendMailOptions[] = [];
  const transport: MailTransport = {
    sendMail: (mail: SendMailOptions): Promise<unknown> => {
      sent.push(mail);
      return Promise.resolve();
    },
  };
  return { service: new MailerService(ENV, transport), sent };
}

describe('MailerService', () => {
  it('sends a verification email with the token in the URL fragment and escapes HTML', async () => {
    const { service, sent } = createCapturingService();
    await expect(
      service.sendVerificationEmail({ to: MAIL_TO, fullName: FULL_NAME, token: TOKEN }),
    ).resolves.toBe(true);

    expect(sent).toHaveLength(1);
    const mail = sent[0];
    const link = `${APP_ORIGIN}/verify#token=${TOKEN}`;
    expect(mail?.from).toBe(ENV.mailFrom);
    expect(mail?.to).toBe(MAIL_TO);
    expect(mail?.subject).toContain('Подтверждение');
    expect(mail?.text).toContain(link);
    expect(mail?.text).toContain('24 часа');
    expect(mail?.text).toContain(FULL_NAME);
    expect(mail?.html).toContain(`href="${link}"`);
    expect(mail?.html).toContain('&lt;b&gt;Тестов&lt;/b&gt; &amp; &quot;коллеги&quot;');
    expect(mail?.html).not.toContain('<b>Тестов</b>');
    expect(mail?.html).not.toContain('<script');
  });

  it('sends a password reset email valid for 30 minutes', async () => {
    const { service, sent } = createCapturingService();
    await expect(
      service.sendPasswordResetEmail({ to: MAIL_TO, fullName: 'Анна', token: TOKEN }),
    ).resolves.toBe(true);

    const mail = sent[0];
    expect(mail?.subject).toContain('Сброс пароля');
    expect(mail?.text).toContain(`${APP_ORIGIN}/reset-password#token=${TOKEN}`);
    expect(mail?.text).toContain('30 минут');
    expect(mail?.html).toContain(`href="${APP_ORIGIN}/reset-password#token=${TOKEN}"`);
    expect(mail?.html).toContain('Анна');
  });

  it('sends an administrator invite with the password setup link', async () => {
    const { service, sent } = createCapturingService();
    await expect(
      service.sendAdminInviteEmail({ to: MAIL_TO, fullName: 'Ольга', token: TOKEN }),
    ).resolves.toBe(true);

    const mail = sent[0];
    expect(mail?.subject).toContain('Приглашение администратора');
    expect(mail?.text).toContain('администратором');
    expect(mail?.text).toContain('30 минут');
    expect(mail?.text).toContain(`${APP_ORIGIN}/reset-password#token=${TOKEN}`);
  });

  it('sends approval and rejection letters; the rejection reason is escaped in HTML', async () => {
    const { service, sent } = createCapturingService();
    await expect(
      service.sendRegistrationApprovedEmail({ to: MAIL_TO, fullName: FULL_NAME }),
    ).resolves.toBe(true);
    const reason = 'Неполные данные <script>alert(1)</script>';
    await expect(
      service.sendRegistrationRejectedEmail({ to: MAIL_TO, fullName: FULL_NAME, reason }),
    ).resolves.toBe(true);

    expect(sent).toHaveLength(2);
    const approved = sent[0];
    expect(approved?.subject).toContain('Регистрация одобрена');
    expect(approved?.text).toContain('одобрил');
    expect(approved?.text).not.toContain('#token=');
    expect(approved?.html).toContain('&lt;b&gt;Тестов&lt;/b&gt;');

    const rejected = sent[1];
    expect(rejected?.subject).toContain('Регистрация отклонена');
    expect(rejected?.text).toContain(`Причина: ${reason}`);
    expect(rejected?.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rejected?.html).not.toContain('<script>');
    expect(rejected?.html).not.toContain('<b>Тестов</b>');
  });

  it('sends a privileged role verification notification to administrators and escapes HTML', async () => {
    const { service, sent } = createCapturingService();
    await expect(
      service.sendAdminPrivilegedVerifiedEmail({
        to: MAIL_TO,
        adminFullName: FULL_NAME,
        applicantFullName: '<b>Заявитель</b>',
        applicantEmail: 'applicant@chetverochka.test',
        applicantRole: 'SUPPLIER',
      }),
    ).resolves.toBe(true);

    expect(sent).toHaveLength(1);
    const mail = sent[0];
    expect(mail?.from).toBe(ENV.mailFrom);
    expect(mail?.to).toBe(MAIL_TO);
    expect(mail?.subject).toContain('Подтверждена почта');
    expect(mail?.text).toContain('SUPPLIER');
    expect(mail?.text).toContain('applicant@chetverochka.test');
    expect(mail?.html).toContain('&lt;b&gt;Заявитель&lt;/b&gt;');
    expect(mail?.html).not.toContain('<b>Заявитель</b>');
  });

  it('does not throw when SMTP is unavailable and logs no email content or token', async () => {
    const warnings: unknown[] = [];
    const capture: LoggerService = {
      log: (): void => undefined,
      error: (): void => undefined,
      warn: (message: unknown): void => {
        warnings.push(message);
      },
    };
    Logger.overrideLogger(capture);
    try {
      const bodyMarker = 'Текст письма с секретом';
      const smtpError = Object.assign(new Error(`550 ${TOKEN} ${bodyMarker} ${MAIL_TO}`), {
        code: 'ECONNECTION',
        command: 'CONN',
        syscall: 'connect',
      });
      const transport: MailTransport = {
        sendMail: (): Promise<unknown> => Promise.reject(smtpError),
      };
      const service = new MailerService(ENV, transport);

      await expect(
        service.sendVerificationEmail({ to: MAIL_TO, fullName: FULL_NAME, token: TOKEN }),
      ).resolves.toBe(false);
      await expect(
        service.sendRegistrationRejectedEmail({
          to: MAIL_TO,
          fullName: FULL_NAME,
          reason: 'Причина-секрет',
        }),
      ).resolves.toBe(false);

      expect(warnings).toHaveLength(2);
      const firstLog: unknown = warnings[0];
      const secondLog: unknown = warnings[1];
      expect(firstLog).toMatchObject({
        kind: 'verify',
        smtpHost: 'mailpit',
        smtpPort: 1025,
        errorName: 'Error',
        errorCode: 'ECONNECTION',
        command: 'CONN',
        syscall: 'connect',
      });
      expect(secondLog).toMatchObject({ kind: 'rejected' });

      const serialized = JSON.stringify([firstLog, secondLog]);
      for (const secret of [
        TOKEN,
        MAIL_TO,
        bodyMarker,
        FULL_NAME,
        'Причина-секрет',
        'Подтвердите',
        'Регистрация',
        '550',
      ]) {
        expect(serialized).not.toContain(secret);
      }
    } finally {
      Logger.overrideLogger(false);
    }
  });

  it('describeMailFailure keeps only safe technical fields', () => {
    const error = Object.assign(new Error(`token=${TOKEN}`), {
      code: `leak ${TOKEN}`,
      command: 'RCPT TO:<secret@example.com>',
      syscall: 'connect',
    });
    const log = describeMailFailure('reset', 'mailpit', 1025, error);
    expect(log).toEqual({
      kind: 'reset',
      smtpHost: 'mailpit',
      smtpPort: 1025,
      errorName: 'Error',
      errorCode: null,
      syscall: 'connect',
      command: null,
    });
    expect(JSON.stringify(log)).not.toContain(TOKEN);
    expect(JSON.stringify(log)).not.toContain('secret@example.com');

    const leakedCode = describeMailFailure('verify', 'mailpit', 1025, {
      code: `leak ${TOKEN}`,
      syscall: 'connect',
    });
    expect(leakedCode.errorCode).toBeNull();
    expect(leakedCode.syscall).toBe('connect');

    expect(describeMailFailure('verify', 'mailpit', 1025, 'raw string error')).toEqual({
      kind: 'verify',
      smtpHost: 'mailpit',
      smtpPort: 1025,
      errorName: 'Error',
      errorCode: null,
      syscall: null,
      command: null,
    });
  });
});
