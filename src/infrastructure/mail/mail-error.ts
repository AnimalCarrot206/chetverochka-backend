import type { MailKind } from './mail-templates.js';

/**
 * Безопасная проекция ошибки SMTP для журнала. Содержит только вид письма, адрес SMTP-сервера
 * и технические коды; текст ошибки, адресат, тема, тело письма, ссылки и токены не попадают в лог.
 */
export interface MailFailureLog {
  kind: MailKind;
  smtpHost: string;
  smtpPort: number;
  errorName: string;
  errorCode: string | null;
  syscall: string | null;
  command: string | null;
}

/**
 * Технические коды (ECONNECTION, EHLO, CONN и т.п.) короткие и состоят из безопасных символов.
 * Ограничение длины и алфавита не даёт случайному содержимому письма или токену попасть в лог
 * даже через нестандартное поле ошибки.
 */
const SAFE_ERROR_TOKEN_PATTERN = /^[A-Za-z0-9_ .:-]{1,32}$/;

function readSafeToken(error: unknown, key: 'code' | 'syscall' | 'command'): string | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const value = (error as Record<string, unknown>)[key];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === 'string' && SAFE_ERROR_TOKEN_PATTERN.test(value) ? value : null;
}

export function describeMailFailure(
  kind: MailKind,
  smtpHost: string,
  smtpPort: number,
  error: unknown,
): MailFailureLog {
  const rawName = error instanceof Error ? error.name : '';
  return {
    kind,
    smtpHost,
    smtpPort,
    errorName: SAFE_ERROR_TOKEN_PATTERN.test(rawName) ? rawName : 'Error',
    errorCode: readSafeToken(error, 'code'),
    syscall: readSafeToken(error, 'syscall'),
    command: readSafeToken(error, 'command'),
  };
}
