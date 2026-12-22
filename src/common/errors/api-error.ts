import { HttpException } from '@nestjs/common';

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_CSV',
  'INVALID_QUANTITY',
  'UNAUTHENTICATED',
  'SESSION_EXPIRED',
  'FORBIDDEN',
  'EMAIL_UNVERIFIED',
  'ACCOUNT_PENDING',
  'ACCOUNT_BLOCKED',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'ALREADY_CLAIMED',
  'INVALID_STATE',
  'DUPLICATE_ITEM',
  'BUDGET_EXCEEDED',
  'PAYMENT_EXISTS',
  'EMAIL_TAKEN',
  'FILE_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'INCOMPLETE_OFFERS',
  'ALLOCATION_MISMATCH',
  'INVITE_EXPIRED',
  'INVALID_TEST_PAYMENT',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const DEFAULT_ERROR_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'Проверьте корректность отправленных данных',
  INVALID_CSV: 'Файл CSV содержит ошибки',
  INVALID_QUANTITY: 'Некорректное количество',
  UNAUTHENTICATED: 'Требуется вход',
  SESSION_EXPIRED: 'Сессия истекла, войдите снова',
  FORBIDDEN: 'Доступ запрещён',
  EMAIL_UNVERIFIED: 'Подтвердите адрес электронной почты',
  ACCOUNT_PENDING: 'Учётная запись ожидает одобрения администратора',
  ACCOUNT_BLOCKED: 'Учётная запись заблокирована',
  NOT_FOUND: 'Ресурс не найден',
  VERSION_CONFLICT: 'Данные уже изменены, обновите страницу',
  ALREADY_CLAIMED: 'Объект уже взят другим исполнителем',
  INVALID_STATE: 'Действие недоступно в текущем состоянии',
  DUPLICATE_ITEM: 'Такая позиция уже есть в заявке',
  BUDGET_EXCEEDED: 'Согласуйте увеличение бюджета',
  PAYMENT_EXISTS: 'Заказ уже оплачен',
  EMAIL_TAKEN: 'Адрес электронной почты уже используется',
  FILE_TOO_LARGE: 'Файл превышает допустимый размер',
  UNSUPPORTED_MEDIA_TYPE: 'Тип файла не поддерживается',
  INCOMPLETE_OFFERS: 'Выбраны не все позиции',
  ALLOCATION_MISMATCH: 'Распределение посылок не совпадает с заказом',
  INVITE_EXPIRED: 'Срок ответа на приглашение истёк',
  INVALID_TEST_PAYMENT: 'Платёж отклонён',
  RATE_LIMITED: 'Слишком много запросов, повторите позже',
  INTERNAL_ERROR: 'Внутренняя ошибка сервера',
  SERVICE_UNAVAILABLE: 'Сервис временно недоступен',
};

export interface ApiErrorOptions {
  details?: Record<string, unknown>;
  retryAfterSeconds?: number;
}

export interface ApiErrorPayload {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
  retryAfterSeconds?: number;
}

export class ApiError extends HttpException {
  constructor(
    status: number,
    code: ErrorCode,
    message: string = DEFAULT_ERROR_MESSAGES[code],
    options: ApiErrorOptions = {},
  ) {
    const payload: ApiErrorPayload = {
      code,
      message,
      ...(options.details === undefined ? {} : { details: options.details }),
      ...(options.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: options.retryAfterSeconds }),
    };
    super(payload, status);
  }
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

export function isApiErrorPayload(value: unknown): value is ApiErrorPayload {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return isErrorCode(record.code) && typeof record.message === 'string';
}
