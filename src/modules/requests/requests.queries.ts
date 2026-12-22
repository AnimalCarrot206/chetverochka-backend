import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { FreeRequestsQueryDto, PageQueryDto, RequestsQueryDto } from './dto/request.dto.js';
import {
  REQUEST_SELECT,
  formatRequestNumber,
  loadRequestCard,
  requestAccessWhere,
  toRequestView,
  type QueueRequestView,
  type RequestCardView,
  type RequestView,
} from './requests.views.js';

const REQUEST_LIST_ROLES: readonly Role[] = ['ORGANIZER', 'PURCHASER'];

export interface RequestListResult {
  data: RequestView[];
  meta: ListMeta;
}

export interface QueueRequestListResult {
  data: QueueRequestView[];
  meta: ListMeta;
}

export interface PageResult<T> {
  data: T[];
  meta: ListMeta;
}

export interface CommentView {
  id: string;
  requestId: string;
  authorId: string;
  text: string;
  createdAt: Date;
}

export interface HistoryEntryView {
  id: string;
  actorId: string | null;
  entity: string;
  entityId: string;
  action: string;
  changes: Prisma.JsonValue;
  createdAt: Date;
  traceId: string;
}

function parsePeriod(
  fromValue: string | undefined,
  toValue: string | undefined,
): { from?: Date; to?: Date } {
  let from: Date | undefined;
  let to: Date | undefined;
  if (fromValue !== undefined) {
    from = new Date(fromValue);
    if (Number.isNaN(from.getTime())) {
      throw validationError('from', 'Некорректная дата');
    }
  }
  if (toValue !== undefined) {
    to = new Date(toValue);
    if (Number.isNaN(to.getTime())) {
      throw validationError('to', 'Некорректная дата');
    }
  }
  if (from !== undefined && to !== undefined && from.getTime() >= to.getTime()) {
    throw validationError('from', 'Начало периода должно быть раньше конца');
  }
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}

export class ListRequestsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: RequestsQueryDto,
  ) {}
}

@QueryHandler(ListRequestsQuery)
export class ListRequestsHandler implements IQueryHandler<ListRequestsQuery, RequestListResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListRequestsQuery): Promise<RequestListResult> {
    assertRole(query.actorRole, REQUEST_LIST_ROLES);
    const { actorId, actorRole } = query;
    const params = query.query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const sort = params.sort ?? 'createdAt';
    const direction = params.direction ?? 'desc';
    const period = parsePeriod(params.from, params.to);

    if (
      actorRole === 'PURCHASER' &&
      params.purchaserId !== undefined &&
      params.purchaserId !== actorId
    ) {
      return { data: [], meta: listMeta(page, pageSize, 0) };
    }

    const where: Prisma.PurchaseRequestWhereInput = { deletedAt: null };
    if (actorRole === 'ORGANIZER') {
      where.event = { organizerId: actorId, deletedAt: null };
      if (params.purchaserId !== undefined) {
        where.purchaserId = params.purchaserId;
      }
    } else {
      where.purchaserId = actorId;
    }
    if (params.eventId !== undefined) {
      where.eventId = params.eventId;
    }
    if (params.status !== undefined) {
      where.status = params.status;
    }
    if (period.from !== undefined || period.to !== undefined) {
      where.createdAt = {
        ...(period.from === undefined ? {} : { gte: period.from }),
        ...(period.to === undefined ? {} : { lt: period.to }),
      };
    }
    const q = params.q?.trim();
    if (q !== undefined && q !== '') {
      const or: Prisma.PurchaseRequestWhereInput[] = [
        { title: { contains: q, mode: 'insensitive' } },
        { note: { contains: q, mode: 'insensitive' } },
      ];
      const numberMatch = /^REQ-(\d{1,6})$/i.exec(q);
      if (numberMatch !== null) {
        const serial = Number.parseInt(numberMatch[1] ?? '', 10);
        if (Number.isFinite(serial)) {
          or.push({ serial });
        }
      }
      where.OR = or;
    }

    const primary: Prisma.PurchaseRequestOrderByWithRelationInput =
      sort === 'deadline'
        ? { deadline: direction }
        : sort === 'title'
          ? { title: direction }
          : sort === 'status'
            ? { status: direction }
            : sort === 'budgetLimit'
              ? { budgetLimit: direction }
              : { createdAt: direction };

    const [rows, total] = await Promise.all([
      this.prisma.purchaseRequest.findMany({
        where,
        orderBy: [primary, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: REQUEST_SELECT,
      }),
      this.prisma.purchaseRequest.count({ where }),
    ]);

    return {
      data: rows.map(toRequestView),
      meta: listMeta(page, pageSize, total),
    };
  }
}

export class ListFreeRequestsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: FreeRequestsQueryDto,
  ) {}
}

@QueryHandler(ListFreeRequestsQuery)
export class ListFreeRequestsHandler implements IQueryHandler<
  ListFreeRequestsQuery,
  QueueRequestListResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListFreeRequestsQuery): Promise<QueueRequestListResult> {
    assertRole(query.actorRole, ['PURCHASER']);
    const params = query.query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const sort = params.sort ?? 'createdAt';
    const direction = params.direction ?? 'desc';
    const period = parsePeriod(params.from, params.to);

    const where: Prisma.PurchaseRequestWhereInput = {
      status: 'NEW',
      purchaserId: null,
      deletedAt: null,
      event: { deletedAt: null, status: { in: ['PLANNING', 'ACTIVE'] } },
    };
    if (period.from !== undefined || period.to !== undefined) {
      where.deadline = {
        ...(period.from === undefined ? {} : { gte: period.from }),
        ...(period.to === undefined ? {} : { lt: period.to }),
      };
    }
    const q = params.q?.trim();
    if (q !== undefined && q !== '') {
      const or: Prisma.PurchaseRequestWhereInput[] = [
        { title: { contains: q, mode: 'insensitive' } },
        { note: { contains: q, mode: 'insensitive' } },
      ];
      const numberMatch = /^REQ-(\d{1,6})$/i.exec(q);
      if (numberMatch !== null) {
        const serial = Number.parseInt(numberMatch[1] ?? '', 10);
        if (Number.isFinite(serial)) {
          or.push({ serial });
        }
      }
      where.OR = or;
    }

    const primary: Prisma.PurchaseRequestOrderByWithRelationInput =
      sort === 'deadline'
        ? { deadline: direction }
        : sort === 'title'
          ? { title: direction }
          : { createdAt: direction };

    const [rows, total] = await Promise.all([
      this.prisma.purchaseRequest.findMany({
        where,
        orderBy: [primary, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, serial: true, title: true, deadline: true, version: true },
      }),
      this.prisma.purchaseRequest.count({ where }),
    ]);

    const counts = new Map<string, number>();
    if (rows.length > 0) {
      const groups = await this.prisma.item.groupBy({
        by: ['requestId'],
        where: { requestId: { in: rows.map((row) => row.id) }, deletedAt: null },
        _count: { _all: true },
      });
      for (const group of groups) {
        counts.set(group.requestId, group._count._all);
      }
    }

    return {
      data: rows.map((row) => ({
        id: row.id,
        number: formatRequestNumber(row.serial),
        title: row.title,
        deadline: row.deadline,
        itemCount: counts.get(row.id) ?? 0,
        version: row.version,
      })),
      meta: listMeta(page, pageSize, total),
    };
  }
}

export class GetRequestQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
  ) {}
}

@QueryHandler(GetRequestQuery)
export class GetRequestHandler implements IQueryHandler<GetRequestQuery, RequestCardView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetRequestQuery): Promise<RequestCardView> {
    assertRole(query.actorRole, REQUEST_LIST_ROLES);
    if (!isUuid(query.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return loadRequestCard(this.prisma, {
      id: query.requestId,
      deletedAt: null,
      ...requestAccessWhere(query.actorId, query.actorRole),
    });
  }
}

async function assertRequestReadable(
  prisma: PrismaService,
  requestId: string,
  actorId: string,
  actorRole: Role,
): Promise<void> {
  if (!isUuid(requestId)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const row = await prisma.purchaseRequest.findFirst({
    where: {
      id: requestId,
      deletedAt: null,
      ...requestAccessWhere(actorId, actorRole),
    },
    select: { id: true },
  });
  if (row === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
}

export class ListCommentsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
    public readonly query: PageQueryDto,
  ) {}
}

@QueryHandler(ListCommentsQuery)
export class ListCommentsHandler implements IQueryHandler<
  ListCommentsQuery,
  PageResult<CommentView>
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListCommentsQuery): Promise<PageResult<CommentView>> {
    assertRole(query.actorRole, REQUEST_LIST_ROLES);
    await assertRequestReadable(this.prisma, query.requestId, query.actorId, query.actorRole);
    const page = query.query.page ?? 1;
    const pageSize = query.query.pageSize ?? 20;
    const where: Prisma.CommentWhereInput = { requestId: query.requestId };
    const [rows, total] = await Promise.all([
      this.prisma.comment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          requestId: true,
          authorId: true,
          text: true,
          createdAt: true,
        },
      }),
      this.prisma.comment.count({ where }),
    ]);
    return { data: rows, meta: listMeta(page, pageSize, total) };
  }
}

export class ListHistoryQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
    public readonly query: PageQueryDto,
  ) {}
}

@QueryHandler(ListHistoryQuery)
export class ListHistoryHandler implements IQueryHandler<
  ListHistoryQuery,
  PageResult<HistoryEntryView>
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListHistoryQuery): Promise<PageResult<HistoryEntryView>> {
    assertRole(query.actorRole, REQUEST_LIST_ROLES);
    await assertRequestReadable(this.prisma, query.requestId, query.actorId, query.actorRole);
    const page = query.query.page ?? 1;
    const pageSize = query.query.pageSize ?? 20;
    const where: Prisma.AuditLogWhereInput = {
      entity: 'PurchaseRequest',
      entityId: query.requestId,
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          actorId: true,
          entity: true,
          entityId: true,
          action: true,
          changes: true,
          createdAt: true,
          traceId: true,
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { data: rows, meta: listMeta(page, pageSize, total) };
  }
}
