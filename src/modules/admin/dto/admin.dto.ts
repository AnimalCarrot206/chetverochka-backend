import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccountStatus, Role } from '../../../generated/prisma/client.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export const ADMIN_USER_SORT_FIELDS = ['createdAt', 'email', 'fullName', 'role', 'status'] as const;
export type AdminUserSortField = (typeof ADMIN_USER_SORT_FIELDS)[number];

export const AUDIT_SORT_FIELDS = [
  'id',
  'createdAt',
  'entity',
  'entityId',
  'actorId',
  'action',
] as const;
export type AuditSortField = (typeof AUDIT_SORT_FIELDS)[number];

export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export class AdminUsersQueryDto {
  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page должен быть целым числом' })
  @Min(1, { message: 'page должен быть не меньше 1' })
  page?: number;

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pageSize должен быть целым числом' })
  @Min(1, { message: 'pageSize должен быть не меньше 1' })
  @Max(100, { message: 'pageSize должен быть не больше 100' })
  pageSize?: number;

  @ApiPropertyOptional({ enum: Role, example: Role.PURCHASER })
  @IsOptional()
  @IsEnum(Role, { message: 'Недопустимая роль' })
  role?: Role;

  @ApiPropertyOptional({ enum: AccountStatus, example: AccountStatus.PENDING })
  @IsOptional()
  @IsEnum(AccountStatus, { message: 'Недопустимый статус' })
  status?: AccountStatus;

  @ApiPropertyOptional({
    example: 'анна',
    maxLength: 100,
    description: 'Поиск по email или ФИО без учёта регистра',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ enum: ADMIN_USER_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(ADMIN_USER_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: AdminUserSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'desc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class AdminAuditQueryDto {
  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page должен быть целым числом' })
  @Min(1, { message: 'page должен быть не меньше 1' })
  page?: number;

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pageSize должен быть целым числом' })
  @Min(1, { message: 'pageSize должен быть не меньше 1' })
  @Max(100, { message: 'pageSize должен быть не больше 100' })
  pageSize?: number;

  @ApiPropertyOptional({ example: 'User' })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'entity должен быть строкой' })
  @MaxLength(100)
  entity?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'entityId должен быть UUID' })
  entityId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'actorId должен быть UUID' })
  actorId?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({}, { message: 'from должен быть датой ISO 8601' })
  from?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({}, { message: 'to должен быть датой ISO 8601' })
  to?: string;

  @ApiPropertyOptional({ enum: AUDIT_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(AUDIT_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: AuditSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'desc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class VersionDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия пользователя' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  version!: number;
}

export class ReasonVersionDto extends VersionDto {
  @ApiProperty({ example: 'Неполные данные регистрации', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Причина должна быть строкой' })
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000, { message: 'Причина не может быть длиннее 1000 символов' })
  reason!: string;
}

export class InviteAdminDto {
  @ApiProperty({ example: 'Ольга Администратор', maxLength: 255 })
  @Transform(trimString)
  @IsString({ message: 'Имя должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите имя' })
  @MaxLength(255)
  fullName!: string;

  @ApiProperty({ example: 'admin2@chetverochka.test', maxLength: 254 })
  @Transform(trimString)
  @IsEmail({}, { message: 'Некорректный адрес электронной почты' })
  @MaxLength(254)
  email!: string;
}
