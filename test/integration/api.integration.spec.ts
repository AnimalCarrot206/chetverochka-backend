import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';

describe('API foundation', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns liveness status in the response envelope', async () => {
    const response = await request(app.getHttpServer()).get('/api/health/live').expect(200);
    expect(response.body).toEqual({ data: { status: 'ok' } });
  });

  it('reports readiness with database and storage available', async () => {
    const response = await request(app.getHttpServer()).get('/api/health/ready').expect(200);
    expect(response.body).toEqual({ data: { status: 'ok' } });
  });

  it('returns the unified error format for unknown routes', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/unknown-route')
      .set('X-Request-Id', 'trace-check-1')
      .expect(404);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Ресурс не найден',
        traceId: 'trace-check-1',
      },
    });
    expect(response.headers['x-request-id']).toBe('trace-check-1');
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it('serves Swagger UI and OpenAPI JSON', async () => {
    await request(app.getHttpServer()).get('/api/docs').expect(200);
    const document = await request(app.getHttpServer()).get('/api/openapi.json').expect(200);
    const body = document.body as {
      paths: Record<string, unknown>;
      components: { schemas: Record<string, unknown> };
    };
    expect(body.paths).toHaveProperty('/api/health/live');
    expect(body.components.schemas).toHaveProperty('ErrorResponseDto');
  });
});
