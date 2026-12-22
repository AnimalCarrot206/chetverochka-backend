import { ApiProperty } from '@nestjs/swagger';
import type { Prisma } from '../../../generated/prisma/client.js';

export class AdminSupplierDto {
  @ApiProperty({ example: '20000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'ООО «Поставщик»' })
  name!: string;

  @ApiProperty({ example: 'г. Москва, ул. Складская, д. 1' })
  pickupAddress!: string;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class AdminUserDto {
  @ApiProperty({ example: '10000000-0000-4000-8000-000000000011' })
  id!: string;

  @ApiProperty({ example: 'organizer@example.com' })
  email!: string;

  @ApiProperty({ example: 'Иван Иванов' })
  fullName!: string;

  @ApiProperty({ type: String, nullable: true, example: '+7 900 000-00-00' })
  phone!: string | null;

  @ApiProperty({
    example: 'ORGANIZER',
    enum: ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER', 'ADMIN'],
  })
  role!: string;

  @ApiProperty({
    example: 'ACTIVE',
    enum: ['UNVERIFIED', 'PENDING', 'ACTIVE', 'REJECTED', 'BLOCKED'],
  })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  verifiedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: () => AdminSupplierDto, nullable: true })
  supplier!: AdminSupplierDto | null;
}

export class AdminUserResponseDto {
  @ApiProperty({ type: () => AdminUserDto })
  data!: AdminUserDto;
}

export class AdminPaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  pageSize!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;
}

export class AdminUserListResponseDto {
  @ApiProperty({ type: () => [AdminUserDto] })
  data!: AdminUserDto[];

  @ApiProperty({ type: () => AdminPaginationMetaDto })
  meta!: AdminPaginationMetaDto;
}

export class AuditDto {
  @ApiProperty({ example: '30000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  actorId!: string | null;

  @ApiProperty({ example: 'User' })
  entity!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  entityId!: string;

  @ApiProperty({ example: 'user.approved' })
  action!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    example: { status: { from: 'PENDING', to: 'ACTIVE' }, version: { from: 1, to: 2 } },
  })
  changes!: Prisma.JsonValue;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ example: 'demo-001' })
  traceId!: string;
}

export class AuditListResponseDto {
  @ApiProperty({ type: () => [AuditDto] })
  data!: AuditDto[];

  @ApiProperty({ type: () => AdminPaginationMetaDto })
  meta!: AdminPaginationMetaDto;
}
