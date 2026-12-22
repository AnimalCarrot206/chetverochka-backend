import { normalizeEmail } from './email.js';

describe('normalizeEmail', () => {
  it('trims and lowercases an email address', () => {
    expect(normalizeEmail('  User.Name+Tag@Example.COM \t')).toBe('user.name+tag@example.com');
  });

  it('is idempotent', () => {
    const once = normalizeEmail(' Buyer@Chetverochka.TEST ');
    expect(once).toBe('buyer@chetverochka.test');
    expect(normalizeEmail(once)).toBe(once);
  });
});
