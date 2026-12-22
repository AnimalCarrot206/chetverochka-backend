import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MulterError } from 'multer';
import { randomUUID } from 'node:crypto';
import {
  ApiError,
  DEFAULT_ERROR_MESSAGES,
  isApiErrorPayload,
  type ApiErrorPayload,
  type ErrorCode,
} from '../errors/api-error.js';

const TRACE_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

const STATUS_CODES: Record<number, ErrorCode> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'INVALID_STATE',
  413: 'FILE_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_ERROR',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

interface ResolvedError {
  status: number;
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
  retryAfterSeconds?: number;
}

export function resolveTraceId(request: Request): string {
  const header = request.headers['x-request-id'];
  const candidate = Array.isArray(header) ? header[0] : header;
  if (typeof candidate === 'string' && TRACE_ID_PATTERN.test(candidate)) {
    return candidate;
  }
  return randomUUID();
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    const traceId = resolveTraceId(request);
    response.setHeader('X-Request-Id', traceId);

    const resolved = this.resolve(exception, traceId);

    if (resolved.status >= 500) {
      this.logger.error(
        {
          traceId,
          method: request.method,
          path: request.path,
          code: resolved.code,
          exception:
            exception instanceof Error
              ? { name: exception.name, message: exception.message, stack: exception.stack }
              : String(exception),
        },
        'Request failed',
      );
    }

    if (resolved.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(resolved.retryAfterSeconds));
    }

    const payload: ApiErrorPayload = {
      code: resolved.code,
      message: resolved.message,
      ...(resolved.details === undefined ? {} : { details: resolved.details }),
    };

    response.status(resolved.status).json({
      error: {
        ...payload,
        traceId,
      },
    });
  }

  private resolve(exception: unknown, traceId: string): ResolvedError {
    if (exception instanceof ApiError) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (isApiErrorPayload(body)) {
        return {
          status,
          code: body.code,
          message: body.message,
          ...(body.details === undefined ? {} : { details: body.details }),
          ...(body.retryAfterSeconds === undefined
            ? {}
            : { retryAfterSeconds: body.retryAfterSeconds }),
        };
      }
    }

    if (exception instanceof MulterError) {
      if (exception.code === 'LIMIT_FILE_SIZE') {
        return {
          status: HttpStatus.PAYLOAD_TOO_LARGE,
          code: 'FILE_TOO_LARGE',
          message: DEFAULT_ERROR_MESSAGES.FILE_TOO_LARGE,
        };
      }
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_ERROR',
        message: DEFAULT_ERROR_MESSAGES.VALIDATION_ERROR,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR');
      const message =
        status >= 500 ? DEFAULT_ERROR_MESSAGES.INTERNAL_ERROR : DEFAULT_ERROR_MESSAGES[code];
      const body = exception.getResponse();
      if (isApiErrorPayload(body)) {
        return {
          status,
          code: body.code,
          message: body.message,
          ...(body.details === undefined ? {} : { details: body.details }),
          ...(body.retryAfterSeconds === undefined
            ? {}
            : { retryAfterSeconds: body.retryAfterSeconds }),
        };
      }
      return { status, code, message };
    }

    this.logger.error(
      {
        traceId,
        exception:
          exception instanceof Error
            ? { name: exception.name, message: exception.message, stack: exception.stack }
            : String(exception),
      },
      'Unhandled exception',
    );

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: DEFAULT_ERROR_MESSAGES.INTERNAL_ERROR,
    };
  }
}
