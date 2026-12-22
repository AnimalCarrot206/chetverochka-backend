import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { AdminAuditQueryDto, AuditSortField, SortDirection } from './dto/admin.dto.js';

const AUDIT_SELECT = {
  id: true,
  actorId: true,
  entity: true,
  entityId: true,
  action: true,
  changes: true,
  createdAt: true,
  traceId: true,
} satisfies Prisma.AuditLogSelect;

type AuditRow = Prisma.AuditLogGetPayload<{ select: typeof AUDIT_SELECT }>;

export interface AuditView {
  id: string;
  actorId: string | null;
  entity: string;
  entityId: string;
  action: string;
  changes: Prisma.JsonValue;
  createdAt: Date;
  traceId: string;
}

interface AuditListResult {
  data: AuditView[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

function auditOrderBy(
  sort: AuditSortField,
  direction: SortDirection,
): Prisma.AuditLogOrderByWithRelationInput[] {
  const primary: Prisma.AuditLogOrderByWithRelationInput =
    sort === 'id'
      ? { id: direction }
      : sort === 'entity'
        ? { entity: direction }
        : sort === 'entityId'
          ? { entityId: direction }
          : sort === 'actorId'
            ? { actorId: direction }
            : sort === 'action'
              ? { action: direction }
              : { createdAt: direction };
  return [primary, { id: 'desc' }];
}

function toAuditView(row: AuditRow): AuditView {
  return {
    id: row.id,
    actorId: row.actorId,
    entity: row.entity,
    entityId: row.entityId,
    action: row.action,
    changes: row.changes,
    createdAt: row.createdAt,
    traceId: row.traceId,
  };
}

@Injectable()
export class AdminAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: AdminAuditQueryDto): Promise<AuditListResult> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const sort = query.sort ?? 'createdAt';
    const direction = query.direction ?? 'desc';

    const where: Prisma.AuditLogWhereInput = {};
    const entity = query.entity?.trim();
    if (entity !== undefined && entity !== '') {
      where.entity = entity;
    }
    if (query.entityId !== undefined) {
      where.entityId = query.entityId;
    }
    if (query.actorId !== undefined) {
      where.actorId = query.actorId;
    }
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from !== undefined) {
      createdAt.gte = new Date(query.from);
    }
    if (query.to !== undefined) {
      createdAt.lt = new Date(query.to);
    }
    if (query.from !== undefined || query.to !== undefined) {
      where.createdAt = createdAt;
    }

    const [entries, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: auditOrderBy(sort, direction),
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: AUDIT_SELECT,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      data: entries.map(toAuditView),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }
}
