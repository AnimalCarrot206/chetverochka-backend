import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL is required for integration tests');
}

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:8080';
process.env.PORT = '3000';
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_ACCESS_SECRET = 'integration-test-secret-value-32-bytes';
process.env.JWT_ISSUER = 'chetverochka-local';
process.env.JWT_AUDIENCE = 'chetverochka-spa';
process.env.ACCESS_TTL_SECONDS = '900';
process.env.REFRESH_TTL_SECONDS = '604800';
process.env.COOKIE_SECURE = 'false';
process.env.SMTP_HOST = 'mailpit';
process.env.SMTP_PORT = '1025';
process.env.MAIL_FROM = 'no-reply@chetverochka.test';
process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'chetverochka-test-uploads-'));
process.env.MAX_UPLOAD_BYTES = '10485760';
process.env.DEMO_SEED = 'false';
process.env.DEMO_PASSWORD = '';
process.env.LOG_LEVEL = 'silent';
