import { createHash } from 'node:crypto';
import { OPAQUE_TOKEN_BYTES, generateOpaqueToken, sha256Hex } from './token-hash.js';

describe('opaque tokens', () => {
  it('generates at least 32 random bytes encoded as base64url', () => {
    const token = generateOpaqueToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(OPAQUE_TOKEN_BYTES);
    expect(OPAQUE_TOKEN_BYTES).toBeGreaterThanOrEqual(32);
    expect(generateOpaqueToken()).not.toBe(token);
  });

  it('rejects fewer than 32 random bytes', () => {
    expect(() => generateOpaqueToken(16)).toThrow(RangeError);
    expect(() => generateOpaqueToken(31)).toThrow(RangeError);
  });

  it('hashes with SHA-256 as hex and never returns the raw value', () => {
    const token = generateOpaqueToken();
    const hash = sha256Hex(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(createHash('sha256').update(token, 'utf8').digest('hex'));
    expect(hash).not.toContain(token);
  });
});
