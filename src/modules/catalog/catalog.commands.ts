import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type {
  CreateCategoryDto,
  CreateProductDto,
  CreateUnitDto,
  UpdateCategoryDto,
  UpdateProductDto,
  UpdateUnitDto,
} from './dto/catalog.dto.js';

const CATALOG_ADMIN_ROLES: readonly Role[] = ['ADMIN'];
const PRODUCT_WRITE_ROLES: readonly Role[] = ['ADMIN', 'PURCHASER'];

export interface CategoryView {
  id: string;
  name: string;
  active: boolean;
  version: number;
}

export interface UnitView {
  id: string;
  code: string;
  name: string;
  fractional: boolean;
  active: boolean;
  version: number;
}

export interface ProductView {
  id: string;
  name: string;
  details: string | null;
  categoryId: string;
  unitId: string;
  version: number;
}

const CATEGORY_SELECT = {
  id: true,
  name: true,
  active: true,
  version: true,
} satisfies Prisma.CategorySelect;

const UNIT_SELECT = {
  id: true,
  code: true,
  name: true,
  fractional: true,
  active: true,
  version: true,
} satisfies Prisma.UnitSelect;

const PRODUCT_SELECT = {
  id: true,
  name: true,
  details: true,
  categoryId: true,
  unitId: true,
  version: true,
} satisfies Prisma.ProductSelect;

function assertVersion(actual: number, expected: number): void {
  if (actual !== expected) {
    throw new ApiError(409, 'VERSION_CONFLICT');
  }
}

function normalizeDetails(value: string | null | undefined): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export class CreateCategoryCommand {
  constructor(
    public readonly actorRole: Role,
    public readonly dto: CreateCategoryDto,
  ) {}
}

@CommandHandler(CreateCategoryCommand)
export class CreateCategoryHandler implements ICommandHandler<CreateCategoryCommand, CategoryView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: CreateCategoryCommand): Promise<CategoryView> {
    assertRole(command.actorRole, CATALOG_ADMIN_ROLES);
    const name = command.dto.name;
    const duplicate = await this.prisma.category.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (duplicate !== null) {
      throw new ApiError(409, 'INVALID_STATE', 'Категория с таким названием уже существует');
    }
    return this.prisma.category.create({
      data: { name },
      select: CATEGORY_SELECT,
    });
  }
}

export class UpdateCategoryCommand {
  constructor(
    public readonly actorRole: Role,
    public readonly categoryId: string,
    public readonly dto: UpdateCategoryDto,
  ) {}
}

@CommandHandler(UpdateCategoryCommand)
export class UpdateCategoryHandler implements ICommandHandler<UpdateCategoryCommand, CategoryView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: UpdateCategoryCommand): Promise<CategoryView> {
    assertRole(command.actorRole, CATALOG_ADMIN_ROLES);
    if (!isUuid(command.categoryId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const { dto } = command;
    if (dto.name === undefined && dto.active === undefined) {
      throw validationError('body', 'Укажите хотя бы одно поле для изменения');
    }

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; name: string; active: boolean; version: number }[]
      >`
        SELECT id, name, active, version
        FROM "Category"
        WHERE id = ${command.categoryId}::uuid
        FOR UPDATE
      `;
      const locked = rows[0];
      if (locked === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertVersion(locked.version, dto.version);

      if (dto.name !== undefined && dto.name.toLowerCase() !== locked.name.toLowerCase()) {
        const duplicate = await tx.category.findFirst({
          where: {
            id: { not: locked.id },
            name: { equals: dto.name, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (duplicate !== null) {
          throw new ApiError(409, 'INVALID_STATE', 'Категория с таким названием уже существует');
        }
      }

      const data: Prisma.CategoryUpdateInput = { version: { increment: 1 } };
      if (dto.name !== undefined) {
        data.name = dto.name;
      }
      if (dto.active !== undefined) {
        data.active = dto.active;
      }
      return tx.category.update({
        where: { id: locked.id },
        data,
        select: CATEGORY_SELECT,
      });
    });
  }
}

export class CreateUnitCommand {
  constructor(
    public readonly actorRole: Role,
    public readonly dto: CreateUnitDto,
  ) {}
}

@CommandHandler(CreateUnitCommand)
export class CreateUnitHandler implements ICommandHandler<CreateUnitCommand, UnitView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: CreateUnitCommand): Promise<UnitView> {
    assertRole(command.actorRole, CATALOG_ADMIN_ROLES);
    const { code, name, fractional } = command.dto;
    const duplicate = await this.prisma.unit.findFirst({
      where: { code: { equals: code, mode: 'insensitive' } },
      select: { id: true },
    });
    if (duplicate !== null) {
      throw new ApiError(409, 'INVALID_STATE', 'Единица с таким кодом уже существует');
    }
    return this.prisma.unit.create({
      data: { code, name, fractional },
      select: UNIT_SELECT,
    });
  }
}

export class UpdateUnitCommand {
  constructor(
    public readonly actorRole: Role,
    public readonly unitId: string,
    public readonly dto: UpdateUnitDto,
  ) {}
}

@CommandHandler(UpdateUnitCommand)
export class UpdateUnitHandler implements ICommandHandler<UpdateUnitCommand, UnitView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: UpdateUnitCommand): Promise<UnitView> {
    assertRole(command.actorRole, CATALOG_ADMIN_ROLES);
    if (!isUuid(command.unitId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const { dto } = command;
    if (dto.name === undefined && dto.active === undefined) {
      throw validationError('body', 'Укажите хотя бы одно поле для изменения');
    }
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          code: string;
          name: string;
          fractional: boolean;
          active: boolean;
          version: number;
        }[]
      >`
        SELECT id, code, name, fractional, active, version
        FROM "Unit"
        WHERE id = ${command.unitId}::uuid
        FOR UPDATE
      `;
      const locked = rows[0];
      if (locked === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertVersion(locked.version, dto.version);

      const data: Prisma.UnitUpdateInput = { version: { increment: 1 } };
      if (dto.name !== undefined) {
        data.name = dto.name;
      }
      if (dto.active !== undefined) {
        data.active = dto.active;
      }
      return tx.unit.update({
        where: { id: locked.id },
        data,
        select: UNIT_SELECT,
      });
    });
  }
}

async function assertActiveCategory(
  tx: Prisma.TransactionClient,
  categoryId: string,
): Promise<void> {
  const category = await tx.category.findUnique({
    where: { id: categoryId },
    select: { active: true },
  });
  if (category === null) {
    throw validationError('categoryId', 'Категория не найдена');
  }
  if (!category.active) {
    throw validationError('categoryId', 'Категория деактивирована');
  }
}

async function assertActiveUnit(tx: Prisma.TransactionClient, unitId: string): Promise<void> {
  const unit = await tx.unit.findUnique({
    where: { id: unitId },
    select: { active: true },
  });
  if (unit === null) {
    throw validationError('unitId', 'Единица измерения не найдена');
  }
  if (!unit.active) {
    throw validationError('unitId', 'Единица измерения деактивирована');
  }
}

export class CreateProductCommand {
  constructor(
    public readonly actorRole: Role,
    public readonly dto: CreateProductDto,
  ) {}
}

@CommandHandler(CreateProductCommand)
export class CreateProductHandler implements ICommandHandler<CreateProductCommand, ProductView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: CreateProductCommand): Promise<ProductView> {
    assertRole(command.actorRole, PRODUCT_WRITE_ROLES);
    const { dto } = command;
    return this.prisma.$transaction(async (tx) => {
      await assertActiveCategory(tx, dto.categoryId);
      await assertActiveUnit(tx, dto.unitId);
      const data: Prisma.ProductUncheckedCreateInput = {
        name: dto.name,
        categoryId: dto.categoryId,
        unitId: dto.unitId,
        details: normalizeDetails(dto.details) ?? null,
      };
      return tx.product.create({ data, select: PRODUCT_SELECT });
    });
  }
}

export class UpdateProductCommand {
  constructor(
    public readonly actorRole: Role,
    public readonly productId: string,
    public readonly dto: UpdateProductDto,
  ) {}
}

@CommandHandler(UpdateProductCommand)
export class UpdateProductHandler implements ICommandHandler<UpdateProductCommand, ProductView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: UpdateProductCommand): Promise<ProductView> {
    assertRole(command.actorRole, PRODUCT_WRITE_ROLES);
    if (!isUuid(command.productId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const { dto } = command;
    const hasChanges =
      dto.name !== undefined ||
      dto.categoryId !== undefined ||
      dto.unitId !== undefined ||
      dto.details !== undefined;
    if (!hasChanges) {
      throw validationError('body', 'Укажите хотя бы одно поле для изменения');
    }

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; categoryId: string; unitId: string; version: number }[]
      >`
        SELECT id, "categoryId", "unitId", version
        FROM "Product"
        WHERE id = ${command.productId}::uuid AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      const locked = rows[0];
      if (locked === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertVersion(locked.version, dto.version);

      if (dto.categoryId !== undefined) {
        await assertActiveCategory(tx, dto.categoryId);
      }
      if (dto.unitId !== undefined) {
        await assertActiveUnit(tx, dto.unitId);
      }

      const data: Prisma.ProductUncheckedUpdateInput = { version: { increment: 1 } };
      if (dto.name !== undefined) {
        data.name = dto.name;
      }
      if (dto.categoryId !== undefined) {
        data.categoryId = dto.categoryId;
      }
      if (dto.unitId !== undefined) {
        data.unitId = dto.unitId;
      }
      if (dto.details !== undefined) {
        data.details = normalizeDetails(dto.details) ?? null;
      }
      return tx.product.update({
        where: { id: locked.id },
        data,
        select: PRODUCT_SELECT,
      });
    });
  }
}

export class DeleteProductCommand {
  constructor(
    public readonly actorRole: Role,
    public readonly productId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(DeleteProductCommand)
export class DeleteProductHandler implements ICommandHandler<DeleteProductCommand, void> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: DeleteProductCommand): Promise<void> {
    assertRole(command.actorRole, PRODUCT_WRITE_ROLES);
    if (!isUuid(command.productId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; version: number }[]>`
        SELECT id, version
        FROM "Product"
        WHERE id = ${command.productId}::uuid AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      const locked = rows[0];
      if (locked === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertVersion(locked.version, command.version);
      const usedByItem = await tx.item.findFirst({
        where: { productId: locked.id, deletedAt: null },
        select: { id: true },
      });
      if (usedByItem !== null) {
        throw new ApiError(409, 'INVALID_STATE');
      }
      await tx.product.update({
        where: { id: locked.id },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
    });
  }
}
