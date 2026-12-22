import { ApiError, isApiErrorPayload, isErrorCode } from './api-error.js';

describe('ApiError', () => {
  it('builds a payload with a default Russian message', () => {
    const error = new ApiError(409, 'ALREADY_CLAIMED');
    expect(error.getStatus()).toBe(409);
    const body: unknown = error.getResponse();
    expect(isApiErrorPayload(body)).toBe(true);
    expect(body).toMatchObject({
      code: 'ALREADY_CLAIMED',
      message: 'Объект уже взят другим исполнителем',
    });
  });

  it('keeps details and retry delay', () => {
    const error = new ApiError(429, 'RATE_LIMITED', undefined, {
      details: { scope: 'login' },
      retryAfterSeconds: 60,
    });
    expect(error.getResponse()).toEqual({
      code: 'RATE_LIMITED',
      message: 'Слишком много запросов, повторите позже',
      details: { scope: 'login' },
      retryAfterSeconds: 60,
    });
  });

  it('recognizes only known codes', () => {
    expect(isErrorCode('NOT_FOUND')).toBe(true);
    expect(isErrorCode('SOMETHING_ELSE')).toBe(false);
  });
});
