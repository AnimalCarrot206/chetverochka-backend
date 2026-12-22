import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { SuppliersQueryDto } from './dto/supplier.dto.js';
import type { SupplierView } from './suppliers.commands.js';

export interface SupplierOptionView {
  id: string;
  name: string;
}

export interface SupplierListResult {
  data: SupplierOptionView[];
  meta: ListMeta;
}

export class ListSuppliersQuery {
  constructor(
    public readonly actorRole: Role,
    public readonly query: SuppliersQueryDto,
  ) {}
}

@QueryHandler(ListSuppliersQuery)
export class ListSuppliersHandler implements IQueryHandler<ListSuppliersQuery, SupplierListResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListSuppliersQuery): Promise<SupplierListResult> {
    assertRole(query.actorRole, ['PURCHASER']);
    const params = query.query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const direction = params.direction ?? 'asc';

    const where: Prisma.SupplierWhereInput = {
      user: { status: 'ACTIVE', deletedAt: null },
    };
    const q = params.q?.trim();
    if (q !== undefined && q !== '') {
      where.name = { contains: q, mode: 'insensitive' };
    }

    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({
        where,
        orderBy: [{ name: direction }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, name: true },
      }),
      this.prisma.supplier.count({ where }),
    ]);

    return { data: rows, meta: listMeta(page, pageSize, total) };
  }
}

export class GetSupplierMeQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
  ) {}
}

@QueryHandler(GetSupplierMeQuery)
export class GetSupplierMeHandler implements IQueryHandler<GetSupplierMeQuery, SupplierView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetSupplierMeQuery): Promise<SupplierView> {
    assertRole(query.actorRole, ['SUPPLIER']);
    const supplier = await this.prisma.supplier.findUnique({
      where: { userId: query.actorId },
      select: { id: true, name: true, pickupAddress: true, version: true },
    });
    if (supplier === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return supplier;
  }
}
