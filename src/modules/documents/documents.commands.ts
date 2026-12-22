import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { Inject } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { UploadDocumentDto } from './dto/document.dto.js';
import {
  assertOrderBelongsToRequest,
  assertSupplierOrder,
  canAccessRequestDocuments,
  DOCUMENT_SELECT,
  loadDocumentRequestContext,
  toDocumentView,
  type DocumentView,
} from './documents.views.js';
import { DOCUMENT_MAX_BYTES, validateDocumentFile } from './documents.validation.js';

export interface UploadedDocumentFile {
  originalname?: string;
  mimetype?: string;
  size: number;
  buffer: Buffer;
}

const DOCUMENT_ROLES: readonly Role[] = ['ORGANIZER', 'PURCHASER', 'SUPPLIER'];

export class UploadDocumentCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: UploadDocumentDto,
    public readonly file: UploadedDocumentFile | undefined,
  ) {}
}

@CommandHandler(UploadDocumentCommand)
export class UploadDocumentHandler
  implements ICommandHandler<UploadDocumentCommand, DocumentView>
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async execute(command: UploadDocumentCommand): Promise<DocumentView> {
    const { actorId, actorRole, traceId, requestId, dto, file } = command;
    assertRole(actorRole, DOCUMENT_ROLES);
    const context = await loadDocumentRequestContext(this.prisma, requestId);

    let orderId: string | null = null;
    if (actorRole === 'SUPPLIER') {
      if (dto.orderId === undefined) {
        throw validationError('orderId', 'Для поставщика обязателен orderId своего заказа');
      }
      await assertSupplierOrder(this.prisma, dto.orderId, requestId, actorId);
      orderId = dto.orderId;
    } else {
      if (!canAccessRequestDocuments(context, actorId, actorRole)) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (dto.orderId !== undefined) {
        await assertOrderBelongsToRequest(this.prisma, dto.orderId, requestId);
        orderId = dto.orderId;
      }
    }

    if (file === undefined) {
      throw validationError('file', 'Выберите файл для загрузки');
    }
    const maxBytes = Math.min(this.env.maxUploadBytes, DOCUMENT_MAX_BYTES);
    if (file.size > maxBytes) {
      throw new ApiError(413, 'FILE_TOO_LARGE');
    }

    const tempDir = join(this.env.uploadDir, 'tmp');
    const tempPath = join(tempDir, `${randomUUID()}.tmp`);
    const storageKey = randomUUID();
    const finalPath = join(this.env.uploadDir, storageKey);
    let moved = false;

    try {
      await mkdir(tempDir, { recursive: true });
      await writeFile(tempPath, file.buffer);
      const validated = validateDocumentFile({
        name: file.originalname,
        mimeType: file.mimetype,
        buffer: file.buffer,
      });
      await rename(tempPath, finalPath);
      moved = true;

      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.document.create({
          data: {
            requestId,
            orderId,
            authorId: actorId,
            kind: dto.kind,
            name: validated.name,
            mime: validated.mime,
            size: file.size,
            storageKey,
          },
          select: DOCUMENT_SELECT,
        });
        await this.audit.write(
          {
            actorId,
            entity: 'Document',
            entityId: created.id,
            action: 'document.uploaded',
            changes: {
              requestId,
              orderId,
              kind: created.kind,
              name: created.name,
              mime: created.mime,
              size: created.size,
            },
            traceId,
          },
          tx,
        );
        return created;
      });
      return toDocumentView(row);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      if (moved) {
        await rm(finalPath, { force: true }).catch(() => undefined);
      }
      throw error;
    }
  }
}

export class DeleteDocumentCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly documentId: string,
  ) {}
}

@CommandHandler(DeleteDocumentCommand)
export class DeleteDocumentHandler implements ICommandHandler<DeleteDocumentCommand, void> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async execute(command: DeleteDocumentCommand): Promise<void> {
    const { actorId, actorRole, traceId, documentId } = command;
    assertRole(actorRole, DOCUMENT_ROLES);
    if (!isUuid(documentId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const doc = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: {
        id: true,
        requestId: true,
        orderId: true,
        authorId: true,
        storageKey: true,
      },
    });
    if (doc === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const context = await loadDocumentRequestContext(this.prisma, doc.requestId);
    if (actorRole === 'SUPPLIER') {
      if (doc.orderId === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      await assertSupplierOrder(this.prisma, doc.orderId, doc.requestId, actorId);
    } else if (!canAccessRequestDocuments(context, actorId, actorRole)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    if (doc.authorId !== actorId) {
      throw new ApiError(403, 'FORBIDDEN');
    }
    if (context.status === 'ARCHIVED') {
      throw new ApiError(409, 'INVALID_STATE', 'Заявка в архиве, удаление документов недоступно');
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.document.updateMany({
        where: { id: doc.id, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (updated.count === 0) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      await this.audit.write(
        {
          actorId,
          entity: 'Document',
          entityId: doc.id,
          action: 'document.deleted',
          changes: { requestId: doc.requestId, orderId: doc.orderId },
          traceId,
        },
        tx,
      );
    });
    await rm(join(this.env.uploadDir, doc.storageKey), { force: true }).catch(() => undefined);
  }
}
