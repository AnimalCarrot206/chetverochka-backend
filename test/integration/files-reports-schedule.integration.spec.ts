import { execSync } from 'node:child_process';
import { mkdir, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { PrismaClient, RequestStatus, Role } from '../../src/generated/prisma/client.js';
import { PasswordHasher } from '../../src/modules/auth/password-hasher.js';
import { ScheduledTasksService } from '../../src/modules/schedule/scheduled-tasks.service.js';
import { buildReportsXlsx } from '../../src/modules/reports/reports.export.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';
const TEN_MIB = 10 * 1024 * 1024;

function binaryParser(
  res: request.Response,
  callback: (err: Error | null, body: Buffer) => void,
): void {
  const stream = res as unknown as IncomingMessage;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => {
    callback(null, Buffer.concat(chunks));
  });
}

function errorCode(response: request.Response): string {
  return (response.body as { error: { code: string } }).error.code;
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy.buffer;
}

interface UserRef {
  id: string;
  email: string;
}

interface DocumentBody {
  id: string;
  requestId: string;
  orderId: string | null;
  authorId: string;
  name: string;
  kind: string;
  mime: string;
  size: number;
  createdAt: string;
}

interface ReportRowBody {
  number: string;
  eventName: string;
  title: string;
  status: string;
  createdAt: string;
  deadline: string;
  organizerName: string;
  purchaserName: string | null;
  budgetLimit: string;
  committed: string;
  paid: string;
  remainingToPay: string;
  acceptedAt: string | null;
}

interface ReportsBody {
  data: ReportRowBody[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
  totals: {
    budgetLimit: string;
    committed: string;
    paid: string;
    remainingToPay: string;
  };
}

interface AuditBody {
  data: {
    id: string;
    actorId: string | null;
    entity: string;
    entityId: string;
    action: string;
    changes: Record<string, unknown>;
    createdAt: string;
    traceId: string;
  }[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(path)));
    } else {
      files.push(path);
    }
  }
  return files.sort();
}

async function xlsxFixture(): Promise<Buffer> {
  return buildReportsXlsx([], {
    budgetLimit: '0.00',
    committed: '0.00',
    paid: '0.00',
    remainingToPay: '0.00',
  });
}

describe('Documents, reports, audit and scheduled tasks (T23, T24, T27)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let unitId: string;
  let categoryId: string;
  let uploadDir: string;

  const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const CSV = Buffer.from('\uFEFFname;quantity\nСтаканы;10\n', 'utf8');

  async function createUser(email: string, role: Role, fullName: string): Promise<UserRef> {
    return prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName,
        role,
        status: 'ACTIVE',
        verifiedAt: new Date(),
      },
      select: { id: true, email: true },
    });
  }

  async function createSupplier(
    email: string,
    name: string,
  ): Promise<{ user: UserRef; supplierId: string }> {
    const user = await createUser(email, 'SUPPLIER', `Поставщик ${name}`);
    const supplier = await prisma.supplier.create({
      data: { userId: user.id, name, pickupAddress: 'Москва, склад 1' },
      select: { id: true },
    });
    return { user, supplierId: supplier.id };
  }

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(response.status).toBe(200);
    return (response.body as { data: { accessToken: string } }).data.accessToken;
  }

  function authed(method: 'get' | 'post' | 'delete', path: string, token: string): request.Test {
    return request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
  }

  function upload(
    path: string,
    token: string,
    buffer: Buffer,
    filename: string,
    contentType: string,
    fields: Record<string, string>,
  ): request.Test {
    let test = authed('post', path, token);
    for (const [key, value] of Object.entries(fields)) {
      test = test.field(key, value);
    }
    return test.attach('file', buffer, { filename, contentType });
  }

  async function createEvent(organizer: UserRef, name: string): Promise<string> {
    const event = await prisma.event.create({
      data: {
        organizerId: organizer.id,
        name,
        type: 'Конференция',
        location: 'Москва, зал А',
        startAt: new Date(Date.now() + 10 * 86_400_000),
        endAt: new Date(Date.now() + 30 * 86_400_000),
        budget: '100000.00',
      },
      select: { id: true },
    });
    return event.id;
  }

  async function createRequest(input: {
    eventId: string;
    purchaserId: string | null;
    title: string;
    status?: RequestStatus;
    budgetLimit?: string;
    committed?: string;
    deadline?: Date;
  }): Promise<string> {
    const row = await prisma.purchaseRequest.create({
      data: {
        eventId: input.eventId,
        purchaserId: input.purchaserId,
        title: input.title,
        deadline: input.deadline ?? new Date(Date.now() + 10 * 86_400_000),
        budgetLimit: input.budgetLimit ?? '10000.00',
        status: input.status ?? 'ORDERED',
        committed: input.committed ?? '0.00',
        revisionNo: 1,
      },
      select: { id: true },
    });
    return row.id;
  }

  async function createOrder(
    requestId: string,
    purchaser: UserRef,
    supplier: { supplierId: string },
    amount: string,
  ): Promise<{ orderId: string; orderLineId: string }> {
    const existingRevision = await prisma.revision.findFirst({
      where: { requestId },
      select: { id: true },
    });
    const revision =
      existingRevision ??
      (await prisma.revision.create({
        data: {
          requestId,
          number: 1,
          authorId: purchaser.id,
          snapshot: {},
          total: amount,
        },
        select: { id: true },
      }));
    const item = await prisma.item.create({
      data: {
        requestId,
        name: 'Стаканы',
        categoryId,
        unitId,
        quantity: '5.000',
      },
      select: { id: true },
    });
    const invitation = await prisma.invitation.create({
      data: {
        requestId,
        supplierId: supplier.supplierId,
        round: 1,
        status: 'ANSWERED',
        expiresAt: new Date(Date.now() + 5 * 86_400_000),
      },
      select: { id: true },
    });
    const offer = await prisma.offer.create({
      data: { invitationId: invitation.id, itemId: item.id, price: '100.00' },
      select: { id: true },
    });
    const order = await prisma.purchaseOrder.create({
      data: {
        revisionId: revision.id,
        supplierId: supplier.supplierId,
        pickup: 'Москва, склад 1',
        destination: 'Москва, зал А',
        delivery: '0.00',
        total: amount,
        status: 'PAID',
        lines: {
          create: {
            offerId: offer.id,
            name: 'Стаканы',
            unitCode: 'шт',
            quantity: '5.000',
            price: '100.00',
            subtotal: amount,
          },
        },
      },
      select: { id: true, lines: { select: { id: true } } },
    });
    return { orderId: order.id, orderLineId: order.lines[0]?.id ?? '' };
  }

  beforeAll(async () => {
    execSync('pnpm exec prisma migrate deploy', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
      stdio: 'pipe',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    prisma = createTestPrisma();
    passwordHash = await app.get(PasswordHasher).hash(PASSWORD);
    const configuredUploadDir = process.env.UPLOAD_DIR;
    if (configuredUploadDir === undefined) {
      throw new Error('UPLOAD_DIR is required');
    }
    uploadDir = configuredUploadDir;
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    unitId = (await prisma.unit.create({ data: { code: 'шт', name: 'Штука', fractional: false } }))
      .id;
    categoryId = (await prisma.category.create({ data: { name: 'Посуда' } })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  describe('documents', () => {
    async function createDocFixture(): Promise<{
      organizer: UserRef;
      purchaser: UserRef;
      supplier1: { user: UserRef; supplierId: string };
      supplier2: { user: UserRef; supplierId: string };
      requestId: string;
      order1: string;
      order2: string;
      organizerToken: string;
      purchaserToken: string;
      supplier1Token: string;
      supplier2Token: string;
      otherPurchaserToken: string;
    }> {
      const organizer = await createUser('org-doc@test.local', 'ORGANIZER', 'Анна Организатор');
      const purchaser = await createUser('pur-doc@test.local', 'PURCHASER', 'Борис Закупщик');
      const otherPurchaser = await createUser(
        'pur-other-doc@test.local',
        'PURCHASER',
        'Чужой Закупщик',
      );
      const supplier1 = await createSupplier('sup1-doc@test.local', 'Поставщик Один');
      const supplier2 = await createSupplier('sup2-doc@test.local', 'Поставщик Два');
      const eventId = await createEvent(organizer, 'Мероприятие документов');
      const requestId = await createRequest({
        eventId,
        purchaserId: purchaser.id,
        title: 'Заявка с документами',
        committed: '936.50',
      });
      const order1 = await createOrder(requestId, purchaser, supplier1, '500.00');
      const order2 = await createOrder(requestId, purchaser, supplier2, '436.50');
      return {
        organizer,
        purchaser,
        supplier1,
        supplier2,
        requestId,
        order1: order1.orderId,
        order2: order2.orderId,
        organizerToken: await login(organizer.email),
        purchaserToken: await login(purchaser.email),
        supplier1Token: await login(supplier1.user.email),
        supplier2Token: await login(supplier2.user.email),
        otherPurchaserToken: await login(otherPurchaser.email),
      };
    }

    it('uploads, lists and downloads documents for request participants; supplier is restricted to own order', async () => {
      const fx = await createDocFixture();
      const base = `/api/requests/${fx.requestId}/documents`;

      const uploadPdf = await upload(
        base,
        fx.organizerToken,
        PDF,
        'Договор.pdf',
        'application/pdf',
        { kind: 'CONTRACT' },
      );
      expect(uploadPdf.status).toBe(201);
      const pdfDoc = (uploadPdf.body as { data: DocumentBody }).data;
      expect(pdfDoc).toMatchObject({
        requestId: fx.requestId,
        orderId: null,
        authorId: fx.organizer.id,
        name: 'Договор.pdf',
        kind: 'CONTRACT',
        mime: 'application/pdf',
        size: PDF.length,
      });

      const uploadCsv = await upload(base, fx.purchaserToken, CSV, 'spec.csv', 'text/csv', {
        kind: 'INVOICE',
        orderId: fx.order1,
      });
      expect(uploadCsv.status).toBe(201);
      const csvDoc = (uploadCsv.body as { data: DocumentBody }).data;
      expect(csvDoc.orderId).toBe(fx.order1);
      expect(csvDoc.mime).toBe('text/csv');

      const xlsx = await xlsxFixture();
      const uploadXlsx = await upload(
        base,
        fx.supplier1Token,
        xlsx,
        'report.xlsx',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        { kind: 'WAYBILL', orderId: fx.order1 },
      );
      expect(uploadXlsx.status).toBe(201);
      const xlsxDoc = (uploadXlsx.body as { data: DocumentBody }).data;
      expect(xlsxDoc.authorId).toBe(fx.supplier1.user.id);
      expect(xlsxDoc.orderId).toBe(fx.order1);

      // Поставщик обязан указать свой orderId.
      const missingOrder = await upload(base, fx.supplier1Token, PNG, 'photo.png', 'image/png', {
        kind: 'PHOTO',
      });
      expect(missingOrder.status).toBe(400);
      expect(errorCode(missingOrder)).toBe('VALIDATION_ERROR');

      const foreignOrder = await upload(base, fx.supplier1Token, PNG, 'photo.png', 'image/png', {
        kind: 'PHOTO',
        orderId: fx.order2,
      });
      expect(foreignOrder.status).toBe(404);
      expect(errorCode(foreignOrder)).toBe('NOT_FOUND');

      // Список: организатор и закупщик видят все документы заявки.
      const organizerList = await authed('get', base, fx.organizerToken);
      expect(organizerList.status).toBe(200);
      expect((organizerList.body as { data: DocumentBody[] }).data).toHaveLength(3);

      const filtered = await authed('get', `${base}?kind=CONTRACT`, fx.purchaserToken);
      expect(filtered.status).toBe(200);
      expect((filtered.body as { data: DocumentBody[] }).data.map((doc) => doc.id)).toEqual([
        pdfDoc.id,
      ]);

      const otherList = await authed('get', base, fx.otherPurchaserToken);
      expect(otherList.status).toBe(404);

      // Поставщик без orderId получает 400, с чужим заказом — 404, со своим — только свой заказ.
      const supplierNoOrder = await authed('get', base, fx.supplier1Token);
      expect(supplierNoOrder.status).toBe(400);
      expect(errorCode(supplierNoOrder)).toBe('VALIDATION_ERROR');
      const supplierForeign = await authed(
        'get',
        `${base}?orderId=${fx.order2}`,
        fx.supplier1Token,
      );
      expect(supplierForeign.status).toBe(404);
      const supplierOwn = await authed('get', `${base}?orderId=${fx.order1}`, fx.supplier1Token);
      expect(supplierOwn.status).toBe(200);
      const supplierDocs = (supplierOwn.body as { data: DocumentBody[] }).data;
      expect(supplierDocs.map((doc) => doc.id).sort()).toEqual([csvDoc.id, xlsxDoc.id].sort());
      expect(supplierDocs.every((doc) => doc.orderId === fx.order1)).toBe(true);

      // Скачивание: только доступный документ, с attachment и nosniff.
      const downloadPdf = await authed(
        'get',
        `/api/documents/${pdfDoc.id}/download`,
        fx.organizerToken,
      )
        .buffer(true)
        .parse(binaryParser);
      expect(downloadPdf.status).toBe(200);
      expect(downloadPdf.headers['content-type']).toContain('application/pdf');
      expect(downloadPdf.headers['content-disposition']).toMatch(/^attachment;/);
      expect(downloadPdf.headers['content-disposition']).toContain(
        encodeURIComponent('Договор.pdf'),
      );
      expect(downloadPdf.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(downloadPdf.body as Buffer, PDF)).toBe(0);

      const csvDownload = await authed(
        'get',
        `/api/documents/${csvDoc.id}/download`,
        fx.supplier1Token,
      )
        .buffer(true)
        .parse(binaryParser);
      expect(csvDownload.status).toBe(200);
      expect(Buffer.compare(csvDownload.body as Buffer, CSV)).toBe(0);

      const supplierForeignDownload = await authed(
        'get',
        `/api/documents/${pdfDoc.id}/download`,
        fx.supplier1Token,
      );
      expect(supplierForeignDownload.status).toBe(404);

      const supplier2Download = await authed(
        'get',
        `/api/documents/${csvDoc.id}/download`,
        fx.supplier2Token,
      );
      expect(supplier2Download.status).toBe(404);

      const otherDownload = await authed(
        'get',
        `/api/documents/${pdfDoc.id}/download`,
        fx.otherPurchaserToken,
      );
      expect(otherDownload.status).toBe(404);
    });

    it('deletes a document only by its author before archive and removes the file from disk', async () => {
      const fx = await createDocFixture();
      const base = `/api/requests/${fx.requestId}/documents`;
      const filesBefore = await listFilesRecursive(uploadDir);
      const uploaded = await upload(
        base,
        fx.organizerToken,
        PDF,
        'Договор.pdf',
        'application/pdf',
        {
          kind: 'CONTRACT',
        },
      );
      expect(uploaded.status).toBe(201);
      const doc = (uploaded.body as { data: DocumentBody }).data;
      const filesAfterUpload = await listFilesRecursive(uploadDir);
      expect(filesAfterUpload).toHaveLength(filesBefore.length + 1);

      const foreignDelete = await authed('delete', `/api/documents/${doc.id}`, fx.purchaserToken);
      expect(foreignDelete.status).toBe(403);
      expect(errorCode(foreignDelete)).toBe('FORBIDDEN');

      const supplierDelete = await authed('delete', `/api/documents/${doc.id}`, fx.supplier1Token);
      expect(supplierDelete.status).toBe(404);

      const deleteOwn = await authed('delete', `/api/documents/${doc.id}`, fx.organizerToken);
      expect(deleteOwn.status).toBe(204);
      expect(await listFilesRecursive(uploadDir)).toEqual(filesBefore);
      const deletedList = await authed('get', base, fx.organizerToken);
      expect((deletedList.body as { data: DocumentBody[] }).data).toHaveLength(0);
      const repeatDelete = await authed('delete', `/api/documents/${doc.id}`, fx.organizerToken);
      expect(repeatDelete.status).toBe(404);

      // Документ в архивной заявке удалить нельзя.
      const uploaded2 = await upload(base, fx.organizerToken, PDF, 'Акт.pdf', 'application/pdf', {
        kind: 'WAYBILL',
      });
      const doc2 = (uploaded2.body as { data: DocumentBody }).data;
      await prisma.purchaseRequest.update({
        where: { id: fx.requestId },
        data: { status: 'ARCHIVED' },
      });
      const archivedDelete = await authed('delete', `/api/documents/${doc2.id}`, fx.organizerToken);
      expect(archivedDelete.status).toBe(409);
      expect(errorCode(archivedDelete)).toBe('INVALID_STATE');
      expect(await listFilesRecursive(uploadDir)).toHaveLength(filesBefore.length + 1);
    });

    it('T27: returns 415/413 for malicious or oversized files and leaves no orphan files', async () => {
      const fx = await createDocFixture();
      const base = `/api/requests/${fx.requestId}/documents`;
      const before = await listFilesRecursive(uploadDir);

      const exe = await upload(
        base,
        fx.organizerToken,
        Buffer.from('MZ\u0090\u0000', 'latin1'),
        'virus.exe',
        'application/octet-stream',
        { kind: 'OTHER' },
      );
      expect(exe.status).toBe(415);
      expect(errorCode(exe)).toBe('UNSUPPORTED_MEDIA_TYPE');

      const html = await upload(
        base,
        fx.organizerToken,
        Buffer.from('<html><script>alert(1)</script></html>'),
        'page.html',
        'text/html',
        { kind: 'OTHER' },
      );
      expect(html.status).toBe(415);
      expect(errorCode(html)).toBe('UNSUPPORTED_MEDIA_TYPE');

      const svg = await upload(
        base,
        fx.organizerToken,
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        'image.svg',
        'image/svg+xml',
        { kind: 'PHOTO' },
      );
      expect(svg.status).toBe(415);
      expect(errorCode(svg)).toBe('UNSUPPORTED_MEDIA_TYPE');

      const spoofed = await upload(
        base,
        fx.organizerToken,
        Buffer.from('<html>not pdf</html>'),
        'fake.pdf',
        'application/pdf',
        { kind: 'CONTRACT' },
      );
      expect(spoofed.status).toBe(415);
      expect(errorCode(spoofed)).toBe('UNSUPPORTED_MEDIA_TYPE');

      const oversized = Buffer.alloc(TEN_MIB + 1, 0x25);
      const tooLarge = await upload(
        base,
        fx.organizerToken,
        oversized,
        'big.pdf',
        'application/pdf',
        { kind: 'CONTRACT' },
      );
      expect(tooLarge.status).toBe(413);
      expect(errorCode(tooLarge)).toBe('FILE_TOO_LARGE');

      expect(await listFilesRecursive(uploadDir)).toEqual(before);
      expect(await prisma.document.count()).toBe(0);
    });
  });

  describe('reports', () => {
    interface ReportFixture {
      organizer: UserRef;
      purchaser: UserRef;
      otherPurchaser: UserRef;
      foreignOrganizer: UserRef;
      supplier: { user: UserRef; supplierId: string };
      eventId: string;
      foreignEventId: string;
      r1Id: string;
      r2Id: string;
      r4Id: string;
      order1Id: string;
      organizerToken: string;
      purchaserToken: string;
      otherPurchaserToken: string;
      foreignOrganizerToken: string;
      supplierToken: string;
      from: string;
      to: string;
    }

    async function createReportFixture(): Promise<ReportFixture> {
      const organizer = await createUser('org-rep@test.local', 'ORGANIZER', 'Анна Организатор');
      const purchaser = await createUser('pur-rep@test.local', 'PURCHASER', 'Борис Закупщик');
      const otherPurchaser = await createUser('pur2-rep@test.local', 'PURCHASER', 'Вера Закупщик');
      const foreignOrganizer = await createUser(
        'org2-rep@test.local',
        'ORGANIZER',
        'Глеб Организатор',
      );
      const supplier = await createSupplier('sup-rep@test.local', 'Поставщик Отчёта');
      const eventId = await createEvent(organizer, 'Конференция 2026');
      const foreignEventId = await createEvent(foreignOrganizer, 'Чужое мероприятие');

      const r1Id = await createRequest({
        eventId,
        purchaserId: purchaser.id,
        title: '=SUM(A1:A2)',
        status: 'ORDERED',
        budgetLimit: '10000.00',
        committed: '936.50',
      });
      const order = await createOrder(r1Id, purchaser, supplier, '500.00');
      await prisma.payment.create({
        data: {
          orderId: order.orderId,
          actorId: organizer.id,
          amount: '600.00',
          requestKey: randomUUID(),
        },
      });
      // Несколько принятых посылок не должны умножать оплату заказа.
      await prisma.parcel.create({
        data: {
          orderId: order.orderId,
          number: 1,
          status: 'ACCEPTED',
          acceptedAt: new Date('2026-03-09T12:00:00.000Z'),
          acceptedById: organizer.id,
        },
      });
      await prisma.parcel.create({
        data: {
          orderId: order.orderId,
          number: 2,
          status: 'ACCEPTED',
          acceptedAt: new Date('2026-03-09T13:00:00.000Z'),
          acceptedById: organizer.id,
        },
      });

      const r2Id = await createRequest({
        eventId,
        purchaserId: purchaser.id,
        title: 'Завершённая закупка',
        status: 'COMPLETED',
        budgetLimit: '5000.25',
        committed: '1000.10',
      });
      const r4Id = await createRequest({
        eventId,
        purchaserId: purchaser.id,
        title: 'Архив без приёмки',
        status: 'ARCHIVED',
        budgetLimit: '0.00',
        committed: '0.00',
      });
      await createRequest({
        eventId: foreignEventId,
        purchaserId: otherPurchaser.id,
        title: 'Чужая заявка',
        status: 'COMPLETED',
        budgetLimit: '100.00',
        committed: '0.00',
      });

      return {
        organizer,
        purchaser,
        otherPurchaser,
        foreignOrganizer,
        supplier,
        eventId,
        foreignEventId,
        r1Id,
        r2Id,
        r4Id,
        order1Id: order.orderId,
        organizerToken: await login(organizer.email),
        purchaserToken: await login(purchaser.email),
        otherPurchaserToken: await login(otherPurchaser.email),
        foreignOrganizerToken: await login(foreignOrganizer.email),
        supplierToken: await login(supplier.user.email),
        from: new Date(Date.now() - 86_400_000).toISOString(),
        to: new Date(Date.now() + 86_400_000).toISOString(),
      };
    }

    function reportUrl(fx: ReportFixture, extra: Record<string, string> = {}): string {
      const params = new URLSearchParams({ from: fx.from, to: fx.to, ...extra });
      return `/api/reports/requests?${params.toString()}`;
    }

    function exportUrl(fx: ReportFixture, extra: Record<string, string>): string {
      const params = new URLSearchParams({ from: fx.from, to: fx.to, ...extra });
      return `/api/reports/requests/export?${params.toString()}`;
    }

    it('returns filtered report with full totals, scoping by role and paid aggregation without parcel multiplication', async () => {
      const fx = await createReportFixture();

      const organizer = await authed(
        'get',
        reportUrl(fx, { sort: 'title', direction: 'asc' }),
        fx.organizerToken,
      );
      expect(organizer.status).toBe(200);
      const body = organizer.body as ReportsBody;
      expect(body.data).toHaveLength(3);
      expect(body.meta).toMatchObject({ page: 1, pageSize: 20, total: 3 });
      expect(body.totals).toEqual({
        budgetLimit: '15000.25',
        committed: '1936.60',
        paid: '600.00',
        remainingToPay: '1336.60',
      });
      const r1 = body.data.find((row) => row.title === '=SUM(A1:A2)');
      expect(r1?.paid).toBe('600.00');
      expect(r1?.remainingToPay).toBe('336.50');
      expect(body.data[0]?.title).toBe('=SUM(A1:A2)');
      expect(body.data.every((row) => row.eventName === 'Конференция 2026')).toBe(true);
      expect(body.data.every((row) => row.organizerName === 'Анна Организатор')).toBe(true);
      expect(r1?.purchaserName).toBe('Борис Закупщик');
      expect(r1?.acceptedAt).toBe('2026-03-09T13:00:00.000Z');

      // Пагинация не влияет на totals.
      const paged = await authed(
        'get',
        reportUrl(fx, { page: '2', pageSize: '1' }),
        fx.organizerToken,
      );
      expect(paged.status).toBe(200);
      const pagedBody = paged.body as ReportsBody;
      expect(pagedBody.data).toHaveLength(1);
      expect(pagedBody.meta).toMatchObject({ page: 2, pageSize: 1, total: 3, totalPages: 3 });
      expect(pagedBody.totals).toEqual(body.totals);

      // closedOnly: COMPLETED и ARCHIVED с принятой посылкой; R4 (архив без приёмки) исключён.
      const closed = await authed('get', reportUrl(fx, { closedOnly: 'true' }), fx.organizerToken);
      expect(closed.status).toBe(200);
      const closedBody = closed.body as ReportsBody;
      expect(closedBody.data.map((row) => row.title)).toEqual(['Завершённая закупка']);
      expect(closedBody.totals).toEqual({
        budgetLimit: '5000.25',
        committed: '1000.10',
        paid: '0.00',
        remainingToPay: '1000.10',
      });

      const ordered = await authed('get', reportUrl(fx, { status: 'ORDERED' }), fx.organizerToken);
      expect((ordered.body as ReportsBody).data.map((row) => row.title)).toEqual(['=SUM(A1:A2)']);

      const byPurchaser = await authed(
        'get',
        reportUrl(fx, { purchaserId: fx.purchaser.id }),
        fx.organizerToken,
      );
      const purchaserTitles = (byPurchaser.body as ReportsBody).data.map((row) => row.title);
      expect(purchaserTitles).toHaveLength(3);
      expect(purchaserTitles).toContain('Архив без приёмки');

      const byForeignPurchaser = await authed(
        'get',
        reportUrl(fx, { purchaserId: fx.otherPurchaser.id }),
        fx.organizerToken,
      );
      expect((byForeignPurchaser.body as ReportsBody).data).toHaveLength(0);

      const byForeignEvent = await authed(
        'get',
        reportUrl(fx, { eventId: fx.foreignEventId }),
        fx.organizerToken,
      );
      expect((byForeignEvent.body as ReportsBody).data).toHaveLength(0);
      expect((byForeignEvent.body as ReportsBody).totals.budgetLimit).toBe('0.00');

      // Закупщик видит только назначенные ему заявки.
      const purchaserReport = await authed(
        'get',
        reportUrl(fx, { sort: 'title', direction: 'asc' }),
        fx.purchaserToken,
      );
      expect(purchaserReport.status).toBe(200);
      expect((purchaserReport.body as ReportsBody).data).toHaveLength(3);
      expect((purchaserReport.body as ReportsBody).totals).toEqual(body.totals);

      const purchaserForeignFilter = await authed(
        'get',
        reportUrl(fx, { purchaserId: fx.otherPurchaser.id }),
        fx.purchaserToken,
      );
      expect((purchaserForeignFilter.body as ReportsBody).data).toHaveLength(0);

      const otherPurchaserReport = await authed('get', reportUrl(fx), fx.otherPurchaserToken);
      expect((otherPurchaserReport.body as ReportsBody).data.map((row) => row.title)).toEqual([
        'Чужая заявка',
      ]);

      const foreignOrganizerReport = await authed('get', reportUrl(fx), fx.foreignOrganizerToken);
      expect((foreignOrganizerReport.body as ReportsBody).data.map((row) => row.title)).toEqual([
        'Чужая заявка',
      ]);

      // Поставщик не имеет доступа к отчётам.
      const supplierReport = await authed('get', reportUrl(fx), fx.supplierToken);
      expect(supplierReport.status).toBe(403);
      expect(errorCode(supplierReport)).toBe('FORBIDDEN');

      const invalidPeriod = await authed(
        'get',
        `/api/reports/requests?from=${encodeURIComponent(fx.to)}&to=${encodeURIComponent(fx.from)}`,
        fx.organizerToken,
      );
      expect(invalidPeriod.status).toBe(400);
      expect(errorCode(invalidPeriod)).toBe('VALIDATION_ERROR');

      const badFormat = await authed('get', exportUrl(fx, { format: 'pdf' }), fx.organizerToken);
      expect(badFormat.status).toBe(400);
      expect(errorCode(badFormat)).toBe('VALIDATION_ERROR');
    });

    it('T24: exports CSV and XLSX with identical sums, numeric totals and neutralized formulas', async () => {
      const fx = await createReportFixture();
      const screen = await authed(
        'get',
        reportUrl(fx, { sort: 'title', direction: 'asc' }),
        fx.organizerToken,
      );
      const screenBody = screen.body as ReportsBody;

      const csvResponse = await authed('get', exportUrl(fx, { format: 'csv' }), fx.organizerToken)
        .buffer(true)
        .parse(binaryParser);
      expect(csvResponse.status).toBe(200);
      expect(csvResponse.headers['content-type']).toContain('text/csv');
      expect(csvResponse.headers['content-disposition']).toMatch(/^attachment;/);
      expect(csvResponse.headers['x-content-type-options']).toBe('nosniff');
      const csvBuffer = csvResponse.body as Buffer;
      expect([csvBuffer[0], csvBuffer[1], csvBuffer[2]]).toEqual([0xef, 0xbb, 0xbf]);
      const csvText = csvBuffer.toString('utf8');
      const csvRecords = parseCsv(csvText, { bom: true, delimiter: ';' });
      expect(csvRecords[0]?.[0]).toBe('Номер');
      expect(csvRecords).toHaveLength(5);
      const csvTitleCells = csvRecords.slice(1, 4).map((row) => row[2]);
      expect(csvTitleCells).toContain("'=SUM(A1:A2)");
      expect(csvText).toContain("'=SUM(A1:A2)");
      const csvTotal = csvRecords[4] ?? [];
      expect(csvTotal[0]).toBe('ИТОГО');
      expect(csvTotal.slice(8, 12)).toEqual([
        screenBody.totals.budgetLimit,
        screenBody.totals.committed,
        screenBody.totals.paid,
        screenBody.totals.remainingToPay,
      ]);

      const xlsxResponse = await authed('get', exportUrl(fx, { format: 'xlsx' }), fx.organizerToken)
        .buffer(true)
        .parse(binaryParser);
      expect(xlsxResponse.status).toBe(200);
      expect(xlsxResponse.headers['content-type']).toContain(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(xlsxResponse.headers['content-disposition']).toContain('requests-report.xlsx');
      expect(xlsxResponse.headers['x-content-type-options']).toBe('nosniff');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(toArrayBuffer(xlsxResponse.body as Buffer));
      const sheet = workbook.getWorksheet('Заявки');
      if (sheet === undefined) throw new Error('Worksheet is missing');
      expect(sheet.rowCount).toBe(5);
      expect(sheet.getRow(1).getCell(1).value).toBe('Номер');
      let formulaRow: ExcelJS.Row | undefined;
      for (let rowNumber = 2; rowNumber <= 4; rowNumber += 1) {
        if (sheet.getRow(rowNumber).getCell(3).value === '=SUM(A1:A2)') {
          formulaRow = sheet.getRow(rowNumber);
        }
      }
      expect(formulaRow).toBeDefined();
      if (formulaRow === undefined) return;
      const formulaCell = formulaRow.getCell(3);
      expect(formulaCell.value).toBe('=SUM(A1:A2)');
      expect(typeof formulaCell.value).toBe('string');
      expect(formulaCell.numFmt).toBe('@');
      expect(typeof formulaRow.getCell(9).value).toBe('number');
      expect(formulaRow.getCell(9).numFmt).toBe('#,##0.00');
      expect(formulaRow.getCell(9).value).toBe(10000);
      expect(formulaRow.getCell(10).value).toBe(936.5);
      expect(formulaRow.getCell(11).value).toBe(600);
      expect(formulaRow.getCell(12).value).toBe(336.5);
      const xlsxTotal = sheet.getRow(5);
      expect(xlsxTotal.getCell(1).value).toBe('ИТОГО');
      const xlsxTotals = [9, 10, 11, 12].map((col) => {
        const value = xlsxTotal.getCell(col).value;
        expect(typeof value).toBe('number');
        expect(xlsxTotal.getCell(col).numFmt).toBe('#,##0.00');
        return (value as number).toFixed(2);
      });
      expect(xlsxTotals).toEqual([
        screenBody.totals.budgetLimit,
        screenBody.totals.committed,
        screenBody.totals.paid,
        screenBody.totals.remainingToPay,
      ]);
      expect(xlsxTotals).toEqual(csvTotal.slice(8, 12));

      // Поставщик получает 403 и на экспорте.
      const supplierExport = await authed(
        'get',
        exportUrl(fx, { format: 'csv' }),
        fx.supplierToken,
      );
      expect(supplierExport.status).toBe(403);
    });

    it('supports buyer filter for purchaser and archive-with-acceptance closedOnly', async () => {
      const fx = await createReportFixture();
      // Заявка ARCHIVED с принятой посылкой считается закрытой.
      const r5Id = await createRequest({
        eventId: fx.eventId,
        purchaserId: fx.purchaser.id,
        title: 'Архив с приёмкой',
        status: 'ARCHIVED',
        budgetLimit: '200.00',
        committed: '0.00',
      });
      const order = await createOrder(r5Id, fx.purchaser, fx.supplier, '200.00');
      await prisma.parcel.create({
        data: {
          orderId: order.orderId,
          number: 1,
          status: 'ACCEPTED',
          acceptedAt: new Date(),
          acceptedById: fx.organizer.id,
        },
      });
      const closed = await authed('get', reportUrl(fx, { closedOnly: 'true' }), fx.organizerToken);
      expect(closed.status).toBe(200);
      const titles = (closed.body as ReportsBody).data.map((row) => row.title).sort();
      expect(titles).toEqual(['Архив с приёмкой', 'Завершённая закупка'].sort());
    });
  });

  describe('admin audit (CQRS)', () => {
    it('is available only to ADMIN and supports filters', async () => {
      const organizer = await createUser('org-audit@test.local', 'ORGANIZER', 'Анна Организатор');
      const purchaser = await createUser('pur-audit@test.local', 'PURCHASER', 'Борис Закупщик');
      const admin = await createUser('admin-audit@test.local', 'ADMIN', 'Администратор');
      const organizerToken = await login(organizer.email);
      const adminToken = await login(admin.email);
      const eventId = await createEvent(organizer, 'Мероприятие аудита');
      const requestId = await createRequest({
        eventId,
        purchaserId: purchaser.id,
        title: 'Заявка для аудита',
      });
      const uploaded = await upload(
        `/api/requests/${requestId}/documents`,
        organizerToken,
        PDF,
        'Договор.pdf',
        'application/pdf',
        { kind: 'CONTRACT' },
      );
      expect(uploaded.status).toBe(201);
      const doc = (uploaded.body as { data: DocumentBody }).data;

      const forbidden = await authed('get', '/api/admin/audit', organizerToken);
      expect(forbidden.status).toBe(403);
      expect(errorCode(forbidden)).toBe('FORBIDDEN');

      const unauthenticated = await request(app.getHttpServer()).get('/api/admin/audit');
      expect(unauthenticated.status).toBe(401);

      const list = await authed(
        'get',
        `/api/admin/audit?entity=Document&actorId=${organizer.id}&entityId=${doc.id}`,
        adminToken,
      );
      expect(list.status).toBe(200);
      const body = list.body as AuditBody;
      expect(body.data).toHaveLength(1);
      expect(body.data[0]).toMatchObject({
        actorId: organizer.id,
        entity: 'Document',
        entityId: doc.id,
        action: 'document.uploaded',
      });
      expect(body.data[0]?.changes).toMatchObject({
        requestId,
        kind: 'CONTRACT',
        name: 'Договор.pdf',
      });
      expect(body.meta).toMatchObject({ page: 1, pageSize: 20, total: 1, totalPages: 1 });

      const futureFrom = new Date(Date.now() + 86_400_000).toISOString();
      const future = await authed(
        'get',
        `/api/admin/audit?from=${encodeURIComponent(futureFrom)}`,
        adminToken,
      );
      expect((future.body as AuditBody).data).toHaveLength(0);

      const badEntityId = await authed('get', '/api/admin/audit?entityId=bad', adminToken);
      expect(badEntityId.status).toBe(400);
    });
  });

  describe('scheduled tasks (T23)', () => {
    it('expires sent invitations idempotently and does not create duplicate deadline reminders', async () => {
      const organizer = await createUser('org-sched@test.local', 'ORGANIZER', 'Анна Организатор');
      const purchaser = await createUser('pur-sched@test.local', 'PURCHASER', 'Борис Закупщик');
      const supplier2 = await createSupplier('sup-sched@test.local', 'Поставщик Расписания');
      const eventId = await createEvent(organizer, 'Мероприятие расписания');
      const requestId = await createRequest({
        eventId,
        purchaserId: purchaser.id,
        title: 'Закупка со сроком через 12 часов',
        status: 'ORDERED',
        deadline: new Date(Date.now() + 12 * 60 * 60 * 1000),
      });
      const farRequestId = await createRequest({
        eventId,
        purchaserId: purchaser.id,
        title: 'Закупка со сроком через трое суток',
        status: 'ORDERED',
        deadline: new Date(Date.now() + 72 * 60 * 60 * 1000),
      });
      const requestRow = await prisma.purchaseRequest.findUniqueOrThrow({
        where: { id: requestId },
        select: { deadline: true },
      });
      const expiredInvitation = await prisma.invitation.create({
        data: {
          requestId,
          supplierId: supplier2.supplierId,
          round: 1,
          status: 'SENT',
          expiresAt: new Date(Date.now() - 60_000),
        },
        select: { id: true },
      });
      const futureInvitation = await prisma.invitation.create({
        data: {
          requestId: farRequestId,
          supplierId: supplier2.supplierId,
          round: 1,
          status: 'SENT',
          expiresAt: new Date(Date.now() + 3_600_000),
        },
        select: { id: true },
      });
      const scheduled = app.get(ScheduledTasksService);

      await scheduled.expireInvitations();
      const expired = await prisma.invitation.findUniqueOrThrow({
        where: { id: expiredInvitation.id },
        select: { status: true },
      });
      expect(expired.status).toBe('EXPIRED');
      const future = await prisma.invitation.findUniqueOrThrow({
        where: { id: futureInvitation.id },
        select: { status: true },
      });
      expect(future.status).toBe('SENT');
      await expect(scheduled.expireInvitations()).resolves.toBe(0);
      expect(
        await prisma.invitation.count({ where: { status: 'EXPIRED', id: expiredInvitation.id } }),
      ).toBe(1);

      // Проверяем статус поставщика в инвайтах и получателей напоминаний.
      await scheduled.sendDeadlineReminders();
      const firstCount = await prisma.notification.count({
        where: { path: `/requests/${requestId}` },
      });
      expect(firstCount).toBe(2);
      const reminders = await prisma.notification.findMany({
        where: { path: `/requests/${requestId}` },
        select: { userId: true, dedupKey: true, type: true },
      });
      expect(reminders.map((row) => row.userId).sort()).toEqual(
        [organizer.id, purchaser.id].sort(),
      );
      expect(new Set(reminders.map((row) => row.dedupKey)).size).toBe(1);
      expect(reminders[0]?.dedupKey).toBe(
        `request.deadline.soon:${requestId}:${requestRow.deadline.toISOString()}`,
      );
      expect(reminders[0]?.type).toBe('request.deadline.soon');
      expect(
        await prisma.notification.count({ where: { path: `/requests/${farRequestId}` } }),
      ).toBe(0);

      await scheduled.sendDeadlineReminders();
      expect(await prisma.notification.count({ where: { path: `/requests/${requestId}` } })).toBe(
        2,
      );
    });

    it('daily cleanup removes expired tokens and sessions and stale temp files', async () => {
      const user = await createUser('cleanup@test.local', 'ORGANIZER', 'Пользователь Очистки');
      const now = Date.now();
      await prisma.actionToken.createMany({
        data: [
          {
            userId: user.id,
            purpose: 'VERIFY',
            tokenHash: `expired-token-${randomUUID()}`,
            expiresAt: new Date(now - 60_000),
          },
          {
            userId: user.id,
            purpose: 'VERIFY',
            tokenHash: `valid-token-${randomUUID()}`,
            expiresAt: new Date(now + 3_600_000),
          },
        ],
      });
      const expiredSession = await prisma.session.create({
        data: {
          userId: user.id,
          refreshHash: `expired-session-${randomUUID()}`,
          expiresAt: new Date(now - 60_000),
        },
        select: { id: true },
      });
      const validSession = await prisma.session.create({
        data: {
          userId: user.id,
          refreshHash: `valid-session-${randomUUID()}`,
          expiresAt: new Date(now + 3_600_000),
        },
        select: { id: true },
      });

      const tempDir = join(uploadDir, 'tmp');
      await mkdir(tempDir, { recursive: true });
      const oldTempFile = join(tempDir, 'old.tmp');
      const freshTempFile = join(tempDir, 'fresh.tmp');
      await writeFile(oldTempFile, 'old');
      await writeFile(freshTempFile, 'fresh');
      const oldTime = new Date(now - 48 * 60 * 60 * 1000);
      await utimes(oldTempFile, oldTime, oldTime);

      const scheduled = app.get(ScheduledTasksService);
      await scheduled.cleanupExpiredData();

      expect(await prisma.actionToken.count({ where: { expiresAt: { lt: new Date() } } })).toBe(0);
      expect(await prisma.actionToken.count({ where: { expiresAt: { gt: new Date() } } })).toBe(1);
      await expect(
        prisma.session.findUniqueOrThrow({ where: { id: expiredSession.id } }),
      ).rejects.toThrow();
      expect(
        await prisma.session.findUniqueOrThrow({ where: { id: validSession.id } }),
      ).toBeDefined();
      await expect(stat(oldTempFile)).rejects.toThrow();
      expect((await stat(freshTempFile)).isFile()).toBe(true);
    });
  });
});
