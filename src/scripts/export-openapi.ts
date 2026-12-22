import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { AppModule } from '../app.module.js';
import { createOpenApiDocument } from '../app.setup.js';

function setDefault(name: string, value: string): void {
  if (!process.env[name]?.trim()) {
    process.env[name] = value;
  }
}

function applyDocumentationDefaults(): void {
  setDefault('NODE_ENV', 'test');
  setDefault('APP_ORIGIN', 'http://localhost:8080');
  setDefault('PORT', '3000');
  setDefault('DATABASE_URL', 'postgresql://openapi:openapi@localhost:5432/openapi');
  setDefault('JWT_ACCESS_SECRET', 'openapi-export-secret-value-at-least-32-bytes');
  setDefault('JWT_ISSUER', 'chetverochka-local');
  setDefault('JWT_AUDIENCE', 'chetverochka-spa');
  setDefault('ACCESS_TTL_SECONDS', '900');
  setDefault('REFRESH_TTL_SECONDS', '604800');
  setDefault('COOKIE_SECURE', 'false');
  setDefault('SMTP_HOST', 'mailpit');
  setDefault('SMTP_PORT', '1025');
  setDefault('MAIL_FROM', 'no-reply@chetverochka.test');
  setDefault('UPLOAD_DIR', join(tmpdir(), 'chetverochka-openapi'));
  setDefault('MAX_UPLOAD_BYTES', '10485760');
  setDefault('DEMO_SEED', 'false');
  setDefault('LOG_LEVEL', 'silent');
}

async function main(): Promise<void> {
  applyDocumentationDefaults();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
    abortOnError: false,
  });
  app.setGlobalPrefix('api');
  const document = createOpenApiDocument(app);

  const outputPath = resolve(process.cwd(), 'docs', 'openapi.json');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  await app.close();
  console.log(`OpenAPI saved to ${outputPath}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
