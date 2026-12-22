import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { Inject } from '@nestjs/common';
import { access, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { ListDocumentsQueryDto } from './dto/document.dto.js';
import {
  assertOrderBelongsToRequest,
  assertSupplierOrder,
  canAccessRequestDocuments,
  DOCUMENT_SELECT,
  loadDocumentRequestContext,
  toDocumentView,
  type DocumentView,
} from './documents.views.js';

const DOCUMENT_ROLES: readonly Role[] = ['ORGANIZER', 'PURCHASER', 'SUPPLIER'];

export class ListDocumentsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
    public readonly query: ListDocumentsQueryDto,
  ) {}
}

@QueryHandler(ListDocumentsQuery)
export class ListDocumentsHandler implements IQueryHandler<
  ListDocumentsQuery,
  { data: DocumentView[] }
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListDocumentsQuery): Promise<{ data: DocumentView[] }> {
    const { actorId, actorRole, requestId, query: params } = query;
    assertRole(actorRole, DOCUMENT_ROLES);
    const context = await loadDocumentRequestContext(this.prisma, requestId);

    const where: Prisma.DocumentWhereInput = { requestId, deletedAt: null };
    if (actorRole === 'SUPPLIER') {
      if (params.orderId === undefined) {
        throw validationError('orderId', 'Для поставщика обязателен orderId своего заказа');
      }
      await assertSupplierOrder(this.prisma, params.orderId, requestId, actorId);
      where.orderId = params.orderId;
    } else {
      if (!canAccessRequestDocuments(context, actorId, actorRole)) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (params.orderId !== undefined) {
        await assertOrderBelongsToRequest(this.prisma, params.orderId, requestId);
        where.orderId = params.orderId;
      }
    }
    if (params.kind !== undefined) {
      where.kind = params.kind;
    }

    const rows = await this.prisma.document.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: DOCUMENT_SELECT,
    });
    return { data: rows.map(toDocumentView) };
  }
}

export class DownloadDocumentQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly documentId: string,
  ) {}
}

export interface DownloadDocumentResult {
  document: DocumentView;
  filePath: string;
}

@QueryHandler(DownloadDocumentQuery)
export class DownloadDocumentHandler implements IQueryHandler<
  DownloadDocumentQuery,
  DownloadDocumentResult
> {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async execute(query: DownloadDocumentQuery): Promise<DownloadDocumentResult> {
    const { actorId, actorRole, documentId } = query;
    assertRole(actorRole, DOCUMENT_ROLES);
    if (!isUuid(documentId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const row = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: { ...DOCUMENT_SELECT, storageKey: true },
    });
    if (row === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const context = await loadDocumentRequestContext(this.prisma, row.requestId);
    if (actorRole === 'SUPPLIER') {
      if (row.orderId === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      await assertSupplierOrder(this.prisma, row.orderId, row.requestId, actorId);
    } else if (!canAccessRequestDocuments(context, actorId, actorRole)) {
      throw new ApiError(404, 'NOT_FOUND');
    }

    const base = resolve(this.env.uploadDir);
    const filePath = resolve(base, row.storageKey);
    if (!filePath.startsWith(`${base}${sep}`)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    try {
      await access(filePath);
    } catch {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const info = await stat(filePath);
    if (!info.isFile()) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return { document: toDocumentView(row), filePath };
  }
}
