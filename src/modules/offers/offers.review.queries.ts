import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { isUuid } from '../../common/uuid.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { RevisionListQueryDto } from './dto/estimate.dto.js';
import {
  REVISION_SELECT,
  accessibleRequestWhere,
  calculateEstimate,
  loadComparison,
  toRevisionView,
  type ComparisonView,
  type EstimateResult,
  type RevisionView,
} from './offers.estimate.js';

const ORGANIZER_OR_PURCHASER: readonly Role[] = ['ORGANIZER', 'PURCHASER'];
const PURCHASER_ROLES: readonly Role[] = ['PURCHASER'];

export interface RevisionListResult {
  data: RevisionView[];
  meta: ListMeta;
}

export class GetComparisonQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
  ) {}
}

@QueryHandler(GetComparisonQuery)
export class GetComparisonHandler implements IQueryHandler<GetComparisonQuery, ComparisonView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetComparisonQuery): Promise<ComparisonView> {
    assertRole(query.actorRole, ORGANIZER_OR_PURCHASER);
    if (!isUuid(query.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.purchaseRequest.findFirst({
        where: {
          id: query.requestId,
          deletedAt: null,
          ...accessibleRequestWhere(query.actorId, query.actorRole),
        },
        select: {
          id: true,
          round: true,
          deadline: true,
          budgetLimit: true,
          version: true,
        },
      });
      if (request === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      return loadComparison(tx, request);
    });
  }
}

export class CalculateEstimateQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
    public readonly offerIds: readonly string[],
  ) {}
}

@QueryHandler(CalculateEstimateQuery)
export class CalculateEstimateHandler implements IQueryHandler<
  CalculateEstimateQuery,
  EstimateResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: CalculateEstimateQuery): Promise<EstimateResult> {
    assertRole(query.actorRole, PURCHASER_ROLES);
    if (!isUuid(query.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.purchaseRequest.findFirst({
        where: {
          id: query.requestId,
          deletedAt: null,
          purchaserId: query.actorId,
          event: { deletedAt: null },
        },
        select: {
          id: true,
          eventId: true,
          round: true,
          deadline: true,
          budgetLimit: true,
          event: { select: { budget: true } },
        },
      });
      if (request === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      return calculateEstimate(tx, request, query.offerIds);
    });
  }
}

export class ListRevisionsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
    public readonly query: RevisionListQueryDto,
  ) {}
}

@QueryHandler(ListRevisionsQuery)
export class ListRevisionsHandler implements IQueryHandler<ListRevisionsQuery, RevisionListResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListRevisionsQuery): Promise<RevisionListResult> {
    assertRole(query.actorRole, ORGANIZER_OR_PURCHASER);
    if (!isUuid(query.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const page = query.query.page ?? 1;
    const pageSize = query.query.pageSize ?? 20;
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.purchaseRequest.findFirst({
        where: {
          id: query.requestId,
          deletedAt: null,
          ...accessibleRequestWhere(query.actorId, query.actorRole),
        },
        select: { id: true },
      });
      if (request === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const where: Prisma.RevisionWhereInput = { requestId: request.id };
      const [rows, total] = await Promise.all([
        tx.revision.findMany({
          where,
          orderBy: [{ number: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: REVISION_SELECT,
        }),
        tx.revision.count({ where }),
      ]);
      return {
        data: rows.map(toRevisionView),
        meta: listMeta(page, pageSize, total),
      };
    });
  }
}

export class GetRevisionQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
    public readonly revisionId: string,
  ) {}
}

@QueryHandler(GetRevisionQuery)
export class GetRevisionHandler implements IQueryHandler<GetRevisionQuery, RevisionView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetRevisionQuery): Promise<RevisionView> {
    assertRole(query.actorRole, ORGANIZER_OR_PURCHASER);
    if (!isUuid(query.requestId) || !isUuid(query.revisionId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.purchaseRequest.findFirst({
        where: {
          id: query.requestId,
          deletedAt: null,
          ...accessibleRequestWhere(query.actorId, query.actorRole),
        },
        select: { id: true },
      });
      if (request === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const row = await tx.revision.findFirst({
        where: { id: query.revisionId, requestId: request.id },
        select: REVISION_SELECT,
      });
      if (row === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      return toRevisionView(row);
    });
  }
}
