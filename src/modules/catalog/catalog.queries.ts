import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { isUuid } from '../../common/uuid.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { CategoryView, ProductView, UnitView } from './catalog.commands.js';
import type { CategoriesQueryDto, ProductsQueryDto, UnitsQueryDto } from './dto/catalog.dto.js';

const CATALOG_READ_ROLES: readonly Role[] = ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'ADMIN'];

export interface CategoryListResult {
  data: CategoryView[];
  meta: ListMeta;
}

export interface UnitListResult {
  data: UnitView[];
  meta: ListMeta;
}

export interface ProductListResult {
  data: ProductView[];
  meta: ListMeta;
}

export class ListCategoriesQuery {
  constructor(
    public readonly actorRole: Role,
    public readonly query: CategoriesQueryDto,
  ) {}
}

@QueryHandler(ListCategoriesQuery)
export class ListCategoriesHandler implements IQueryHandler<
  ListCategoriesQuery,
  CategoryListResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListCategoriesQuery): Promise<CategoryListResult> {
    assertRole(query.actorRole, CATALOG_READ_ROLES);
    const params = query.query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const sort = params.sort ?? 'name';
    const direction = params.direction ?? 'asc';

    const where: Prisma.CategoryWhereInput = {};
    if (params.active !== undefined) {
      where.active = params.active;
    }
    const q = params.q?.trim();
    if (q !== undefined && q !== '') {
      where.name = { contains: q, mode: 'insensitive' };
    }

    const primary: Prisma.CategoryOrderByWithRelationInput =
      sort === 'active'
        ? { active: direction }
        : sort === 'version'
          ? { version: direction }
          : { name: direction };

    const [rows, total] = await Promise.all([
      this.prisma.category.findMany({
        where,
        orderBy: [primary, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, name: true, active: true, version: true },
      }),
      this.prisma.category.count({ where }),
    ]);

    return { data: rows, meta: listMeta(page, pageSize, total) };
  }
}

export class ListUnitsQuery {
  constructor(
    public readonly actorRole: Role,
    public readonly query: UnitsQueryDto,
  ) {}
}

@QueryHandler(ListUnitsQuery)
export class ListUnitsHandler implements IQueryHandler<ListUnitsQuery, UnitListResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListUnitsQuery): Promise<UnitListResult> {
    assertRole(query.actorRole, CATALOG_READ_ROLES);
    const params = query.query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const sort = params.sort ?? 'name';
    const direction = params.direction ?? 'asc';

    const where: Prisma.UnitWhereInput = {};
    if (params.active !== undefined) {
      where.active = params.active;
    }
    const q = params.q?.trim();
    if (q !== undefined && q !== '') {
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
      ];
    }

    const primary: Prisma.UnitOrderByWithRelationInput =
      sort === 'code'
        ? { code: direction }
        : sort === 'fractional'
          ? { fractional: direction }
          : sort === 'active'
            ? { active: direction }
            : sort === 'version'
              ? { version: direction }
              : { name: direction };

    const [rows, total] = await Promise.all([
      this.prisma.unit.findMany({
        where,
        orderBy: [primary, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          code: true,
          name: true,
          fractional: true,
          active: true,
          version: true,
        },
      }),
      this.prisma.unit.count({ where }),
    ]);

    return { data: rows, meta: listMeta(page, pageSize, total) };
  }
}

export class ListProductsQuery {
  constructor(
    public readonly actorRole: Role,
    public readonly query: ProductsQueryDto,
  ) {}
}

@QueryHandler(ListProductsQuery)
export class ListProductsHandler implements IQueryHandler<ListProductsQuery, ProductListResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListProductsQuery): Promise<ProductListResult> {
    assertRole(query.actorRole, CATALOG_READ_ROLES);
    const params = query.query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const sort = params.sort ?? 'name';
    const direction = params.direction ?? 'asc';

    const where: Prisma.ProductWhereInput = { deletedAt: null };
    if (params.categoryId !== undefined) {
      where.categoryId = params.categoryId;
    }
    const q = params.q?.trim();
    if (q !== undefined && q !== '') {
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { details: { contains: q, mode: 'insensitive' } },
      ];
    }

    const primary: Prisma.ProductOrderByWithRelationInput =
      sort === 'categoryId'
        ? { categoryId: direction }
        : sort === 'version'
          ? { version: direction }
          : { name: direction };

    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: [primary, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          name: true,
          details: true,
          categoryId: true,
          unitId: true,
          version: true,
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    return { data: rows, meta: listMeta(page, pageSize, total) };
  }
}

export class GetProductQuery {
  constructor(
    public readonly actorRole: Role,
    public readonly productId: string,
  ) {}
}

@QueryHandler(GetProductQuery)
export class GetProductHandler implements IQueryHandler<GetProductQuery, ProductView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetProductQuery): Promise<ProductView> {
    assertRole(query.actorRole, CATALOG_READ_ROLES);
    if (!isUuid(query.productId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const product = await this.prisma.product.findFirst({
      where: { id: query.productId, deletedAt: null },
      select: {
        id: true,
        name: true,
        details: true,
        categoryId: true,
        unitId: true,
        version: true,
      },
    });
    if (product === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return product;
  }
}
