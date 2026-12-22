import { EnvValidationError, loadEnv } from './env.js';

const BASE_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_ORIGIN: 'http://localhost:8080',
  PORT: '3000',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/chetverochka?schema=public',
  JWT_ACCESS_SECRET: '0123456789abcdef0123456789abcdef',
  JWT_ISSUER: 'chetverochka-local',
  JWT_AUDIENCE: 'chetverochka-spa',
  ACCESS_TTL_SECONDS: '900',
  REFRESH_TTL_SECONDS: '604800',
  COOKIE_SECURE: 'false',
  SMTP_HOST: 'mailpit',
  SMTP_PORT: '1025',
  MAIL_FROM: 'no-reply@chetverochka.test',
  UPLOAD_DIR: './data/uploads',
  MAX_UPLOAD_BYTES: '10485760',
  DEMO_SEED: 'false',
  DEMO_PASSWORD: '',
  LOG_LEVEL: 'info',
};

describe('loadEnv', () => {
  it('parses a valid environment', () => {
    const env = loadEnv(BASE_ENV);
    expect(env.port).toBe(3000);
    expect(env.appOrigin).toBe('http://localhost:8080');
    expect(env.cookieSecure).toBe(false);
    expect(env.demoSeed).toBe(false);
    expect(env.demoPassword).toBeUndefined();
  });

  it('names missing variables without printing secret values', () => {
    const source = { ...BASE_ENV, JWT_ACCESS_SECRET: '', DATABASE_URL: '' };
    let caught: unknown;
    try {
      loadEnv(source);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EnvValidationError);
    const error = caught as EnvValidationError;
    expect(error.variables).toEqual(expect.arrayContaining(['JWT_ACCESS_SECRET', 'DATABASE_URL']));
    expect(error.message).not.toContain('0123456789abcdef');
  });

  it('rejects a short JWT secret', () => {
    expect(() => loadEnv({ ...BASE_ENV, JWT_ACCESS_SECRET: 'short-secret' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('requires DEMO_PASSWORD with valid length when DEMO_SEED is enabled', () => {
    expect(() => loadEnv({ ...BASE_ENV, DEMO_SEED: 'true', DEMO_PASSWORD: '' })).toThrow(
      /DEMO_PASSWORD/,
    );
    expect(() => loadEnv({ ...BASE_ENV, DEMO_SEED: 'true', DEMO_PASSWORD: 'too-short' })).toThrow(
      /DEMO_PASSWORD/,
    );
    const env = loadEnv({
      ...BASE_ENV,
      DEMO_SEED: 'true',
      DEMO_PASSWORD: 'DemoPassword-2026!',
    });
    expect(env.demoPassword).toBe('DemoPassword-2026!');
  });

  it('rejects invalid booleans and numbers', () => {
    expect(() => loadEnv({ ...BASE_ENV, COOKIE_SECURE: 'yes' })).toThrow(/COOKIE_SECURE/);
    expect(() => loadEnv({ ...BASE_ENV, PORT: '70000' })).toThrow(/PORT/);
  });

  it('normalizes APP_ORIGIN and rejects paths', () => {
    expect(loadEnv({ ...BASE_ENV, APP_ORIGIN: 'http://localhost:8080/' }).appOrigin).toBe(
      'http://localhost:8080',
    );
    expect(() => loadEnv({ ...BASE_ENV, APP_ORIGIN: 'http://localhost:8080/app' })).toThrow(
      /APP_ORIGIN/,
    );
  });
});
