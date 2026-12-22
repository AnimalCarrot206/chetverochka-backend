import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { InvitationStatus, Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { isUuid } from '../../common/uuid.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { InvitationsQueryDto, RequestInvitationsQueryDto } from './dto/invitation.dto.js';
import { isExpired } from './offers.rules.js';
import {
  INVITATION_SELECT,
  buildInvitationViews,
  findSupplierIdByUser,
  type InvitationView,
} from './offers.views.js';

const PURCHASER_ROLES: readonly Role[] = ['PURCHASER'];
const SUPPLIER_ROLES: readonly Role[] = ['SUPPLIER'];

export interface InvitationListResult {
  data: InvitationView[];
  meta: ListMeta;
}

export class ListRequestInvitationsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly requestId: string,
    public readonly query: RequestInvitationsQueryDto,
  ) {}
}

@QueryHandler(ListRequestInvitationsQuery)
export class ListRequestInvitationsHandler implements IQueryHandler<
  ListRequestInvitationsQuery,
  InvitationListResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListRequestInvitationsQuery): Promise<InvitationListResult> {
    assertRole(query.actorRole, PURCHASER_ROLES);
    if (!isUuid(query.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.purchaseRequest.findFirst({
        where: {
          id: query.requestId,
          deletedAt: null,
          event: { deletedAt: null },
          purchaserId: query.actorId,
        },
        select: { id: true },
      });
      if (request === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const now = new Date();
      await tx.invitation.updateMany({
        where: { requestId: request.id, status: 'SENT', expiresAt: { lte: now } },
        data: { status: 'EXPIRED', version: { increment: 1 } },
      });
      const where: Prisma.InvitationWhereInput = {
        requestId: request.id,
        ...(query.query.round === undefined ? {} : { round: query.query.round }),
      };
      const page = query.query.page ?? 1;
      const pageSize = query.query.pageSize ?? 20;
      const [rows, total] = await Promise.all([
        tx.invitation.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: INVITATION_SELECT,
        }),
        tx.invitation.count({ where }),
      ]);
      return {
        data: await buildInvitationViews(tx, rows),
        meta: listMeta(page, pageSize, total),
      };
    });
  }
}

export class ListSupplierInvitationsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: InvitationsQueryDto,
  ) {}
}

@QueryHandler(ListSupplierInvitationsQuery)
export class ListSupplierInvitationsHandler implements IQueryHandler<
  ListSupplierInvitationsQuery,
  InvitationListResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListSupplierInvitationsQuery): Promise<InvitationListResult> {
    assertRole(query.actorRole, SUPPLIER_ROLES);
    return this.prisma.$transaction(async (tx) => {
      const supplierId = await findSupplierIdByUser(tx, query.actorId);
      const now = new Date();
      await tx.invitation.updateMany({
        where: { supplierId, status: 'SENT', expiresAt: { lte: now } },
        data: { status: 'EXPIRED', version: { increment: 1 } },
      });
      const status: InvitationStatus | undefined = query.query.status;
      const where: Prisma.InvitationWhereInput = {
        supplierId,
        ...(status === undefined ? {} : { status }),
      };
      const page = query.query.page ?? 1;
      const pageSize = query.query.pageSize ?? 20;
      const [rows, total] = await Promise.all([
        tx.invitation.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: INVITATION_SELECT,
        }),
        tx.invitation.count({ where }),
      ]);
      return {
        data: await buildInvitationViews(tx, rows),
        meta: listMeta(page, pageSize, total),
      };
    });
  }
}

export class GetSupplierInvitationQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly invitationId: string,
  ) {}
}

@QueryHandler(GetSupplierInvitationQuery)
export class GetSupplierInvitationHandler implements IQueryHandler<
  GetSupplierInvitationQuery,
  InvitationView
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetSupplierInvitationQuery): Promise<InvitationView> {
    assertRole(query.actorRole, SUPPLIER_ROLES);
    if (!isUuid(query.invitationId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const supplierId = await findSupplierIdByUser(tx, query.actorId);
      const existing = await tx.invitation.findFirst({
        where: { id: query.invitationId, supplierId },
        select: { id: true, status: true, expiresAt: true },
      });
      if (existing === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (existing.status === 'SENT' && isExpired(existing.expiresAt, new Date())) {
        await tx.invitation.updateMany({
          where: { id: existing.id, status: 'SENT' },
          data: { status: 'EXPIRED', version: { increment: 1 } },
        });
      }
      const row = await tx.invitation.findUniqueOrThrow({
        where: { id: existing.id },
        select: INVITATION_SELECT,
      });
      const [view] = await buildInvitationViews(tx, [row]);
      if (view === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      return view;
    });
  }
}
