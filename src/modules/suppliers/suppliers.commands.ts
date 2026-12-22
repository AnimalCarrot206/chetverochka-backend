import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import type { Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { validationError } from '../../common/validation.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { UpdateSupplierMeDto } from './dto/supplier.dto.js';

export interface SupplierView {
  id: string;
  name: string;
  pickupAddress: string;
  version: number;
}

export class UpdateSupplierMeCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly dto: UpdateSupplierMeDto,
  ) {}
}

@CommandHandler(UpdateSupplierMeCommand)
export class UpdateSupplierMeHandler implements ICommandHandler<
  UpdateSupplierMeCommand,
  SupplierView
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: UpdateSupplierMeCommand): Promise<SupplierView> {
    assertRole(command.actorRole, ['SUPPLIER']);
    const { dto } = command;
    if (dto.name === undefined && dto.pickupAddress === undefined) {
      throw validationError('body', 'Укажите хотя бы одно поле для изменения');
    }
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; name: string; pickupAddress: string; version: number }[]
      >`
        SELECT id, name, "pickupAddress", version
        FROM "Supplier"
        WHERE "userId" = ${command.actorId}::uuid
        FOR UPDATE
      `;
      const locked = rows[0];
      if (locked === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (locked.version !== dto.version) {
        throw new ApiError(409, 'VERSION_CONFLICT');
      }
      if (dto.pickupAddress !== undefined && dto.pickupAddress !== locked.pickupAddress) {
        const order = await tx.purchaseOrder.findFirst({
          where: { supplierId: locked.id },
          select: { id: true },
        });
        if (order !== null) {
          throw new ApiError(
            409,
            'INVALID_STATE',
            'Адрес забора нельзя изменить после оформления первого заказа',
          );
        }
      }
      const data: { version: { increment: number }; name?: string; pickupAddress?: string } = {
        version: { increment: 1 },
      };
      if (dto.name !== undefined) {
        data.name = dto.name;
      }
      if (dto.pickupAddress !== undefined) {
        data.pickupAddress = dto.pickupAddress;
      }
      return tx.supplier.update({
        where: { id: locked.id },
        data,
        select: { id: true, name: true, pickupAddress: true, version: true },
      });
    });
  }
}
