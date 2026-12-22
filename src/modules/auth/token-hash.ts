import { createHash, randomBytes } from 'node:crypto';

/** Минимальная длина случайного значения непрозрачного токена — 32 байта (256 бит). */
export const OPAQUE_TOKEN_BYTES = 32;

export function generateOpaqueToken(bytes: number = OPAQUE_TOKEN_BYTES): string {
  if (!Number.isInteger(bytes) || bytes < OPAQUE_TOKEN_BYTES) {
    throw new RangeError(`Opaque token must contain at least ${OPAQUE_TOKEN_BYTES} random bytes`);
  }
  return randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
