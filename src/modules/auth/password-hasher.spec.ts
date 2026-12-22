import { ApiError } from '../../common/errors/api-error.js';
import { PasswordHasher, getPasswordPolicyViolation } from './password-hasher.js';

async function captureApiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected ApiError to be thrown');
}

describe('PasswordHasher', () => {
  const hasher = new PasswordHasher();

  it('hashes a 12-character password with Argon2id and verifies it', async () => {
    const password = 'Twelve-chars';
    expect(password).toHaveLength(12);
    const hash = await hasher.hash(password);
    const parts = hash.split('$');
    expect(parts[1]).toBe('argon2id');
    expect(parts[3]).toBe('m=19456,t=2,p=1');
    await expect(hasher.verify(hash, password)).resolves.toBe(true);
  });

  it('accepts a 128-character password and uses an individual salt for every hash', async () => {
    const password = 'a'.repeat(128);
    const first = await hasher.hash(password);
    const second = await hasher.hash(password);
    expect(first).not.toBe(second);
    await expect(hasher.verify(first, password)).resolves.toBe(true);
    await expect(hasher.verify(second, password)).resolves.toBe(true);
  });

  it('rejects 11 and 129 characters with VALIDATION_ERROR details', async () => {
    const cases = ['a'.repeat(11), 'a'.repeat(129)];
    for (const password of cases) {
      expect(getPasswordPolicyViolation(password)).not.toBeNull();
      const error = await captureApiError(hasher.hash(password));
      expect(error.getStatus()).toBe(400);
      const body: unknown = error.getResponse();
      expect(body).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { fields: [{ field: 'password' }] },
      });
    }
    const named = await captureApiError(hasher.hash('short', 'newPassword'));
    expect(named.getResponse()).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { fields: [{ field: 'newPassword' }] },
    });
    expect(getPasswordPolicyViolation('a'.repeat(12))).toBeNull();
    expect(getPasswordPolicyViolation('a'.repeat(128))).toBeNull();
  });

  it('keeps leading and trailing spaces as part of the password', async () => {
    const password = '  Secret-pass  ';
    expect(password).toHaveLength(15);
    const hash = await hasher.hash(password);
    await expect(hasher.verify(hash, password)).resolves.toBe(true);
    await expect(hasher.verify(hash, 'Secret-pass')).resolves.toBe(false);
    await expect(hasher.verify(hash, '  Secret-pass')).resolves.toBe(false);
    await expect(hasher.verify(hash, '  secret-pass  ')).resolves.toBe(false);
    expect(getPasswordPolicyViolation('  short  ')).not.toBeNull();
  });

  it('returns false instead of throwing for wrong passwords and malformed hashes', async () => {
    const password = 'Correct-Pass-1';
    const hash = await hasher.hash(password);
    await expect(hasher.verify(hash, 'Wrong-Pass-12')).resolves.toBe(false);
    await expect(hasher.verify('', password)).resolves.toBe(false);
    await expect(hasher.verify('not-a-hash', password)).resolves.toBe(false);
    await expect(hasher.verify('$argon2id$broken', password)).resolves.toBe(false);
    await expect(
      hasher.verify('$argon2i$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$broken', password),
    ).resolves.toBe(false);
  });
});
