import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvitationStatus } from '../../../generated/prisma/client.js';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';
import { MONEY_INPUT_PATTERN } from '../../../common/validation.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export class CreateInvitationsDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 100 })
  @IsArray({ message: 'supplierIds должен быть массивом' })
  @ArrayMinSize(1, { message: 'Выберите хотя бы одного поставщика' })
  @ArrayMaxSize(100, { message: 'Не более 100 поставщиков за раз' })
  @ArrayUnique({ message: 'Поставщики не должны повторяться' })
  @IsUUID('4', { each: true, message: 'supplierIds должен содержать UUID' })
  supplierIds!: string[];

  @ApiProperty({ format: 'date-time', example: '2026-12-21T10:00:00.000Z' })
  @IsString({ message: 'expiresAt должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'expiresAt должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'expiresAt должен быть датой ISO 8601' })
  expiresAt!: string;
}

export class RequestInvitationsQueryDto {
  @ApiPropertyOptional({ example: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'round должен быть целым числом' })
  @Min(1, { message: 'round должен быть не меньше 1' })
  round?: number;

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
}

export class InvitationsQueryDto {
  @ApiPropertyOptional({ enum: InvitationStatus })
  @IsOptional()
  @IsEnum(InvitationStatus, { message: 'Недопустимый статус приглашения' })
  status?: InvitationStatus;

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
}

export class InvitationVersionDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия приглашения' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class OfferLineInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4', { message: 'itemId должен быть UUID' })
  itemId!: string;

  @ApiProperty({ type: String, example: '125.50', description: 'Цена за единицу строкой' })
  @IsString({ message: 'Цена должна быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'Цена должна быть числом с не более чем двумя знаками после запятой',
  })
  price!: string;
}

export class RespondInvitationDto extends InvitationVersionDto {
  @ApiProperty({ type: () => [OfferLineInputDto], minItems: 1, maxItems: 500 })
  @IsArray({ message: 'lines должен быть массивом' })
  @ArrayMinSize(1, { message: 'Укажите хотя бы одну позицию' })
  @ArrayMaxSize(500, { message: 'Слишком много позиций' })
  @ValidateNested({ each: true })
  @Type(() => OfferLineInputDto)
  lines!: OfferLineInputDto[];

  @ApiProperty({
    type: String,
    example: '100.00',
    description: 'Стоимость доставки на всё предложение строкой',
  })
  @IsString({ message: 'Доставка должна быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'Доставка должна быть числом с не более чем двумя знаками после запятой',
  })
  delivery!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-20T10:00:00.000Z' })
  @IsString({ message: 'supplyAt должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'supplyAt должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'supplyAt должен быть датой ISO 8601' })
  supplyAt!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Условия должны быть строкой' })
  @MaxLength(1000, { message: 'Условия не могут быть длиннее 1000 символов' })
  terms?: string | null;
}

export class DeclineInvitationDto extends InvitationVersionDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Причина должна быть строкой' })
  @MaxLength(1000, { message: 'Причина не может быть длиннее 1000 символов' })
  reason?: string | null;
}

export class OfferDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  itemId!: string;

  @ApiProperty({ example: '125.50' })
  price!: string;
}

export class InvitationItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  productId!: string | null;

  @ApiProperty({ example: 'Стаканы' })
  name!: string;

  @ApiProperty({ format: 'uuid' })
  categoryId!: string;

  @ApiProperty({ format: 'uuid' })
  unitId!: string;

  @ApiProperty({ type: String, nullable: true })
  details!: string | null;

  @ApiProperty({ example: '50.000' })
  quantity!: string;
}

export class InvitationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ format: 'uuid' })
  supplierId!: string;

  @ApiProperty({ example: 1 })
  round!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: Date;

  @ApiProperty({ enum: InvitationStatus, example: InvitationStatus.SENT })
  status!: InvitationStatus;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: () => [InvitationItemDto] })
  items!: InvitationItemDto[];

  @ApiProperty({ type: () => [OfferDto] })
  offers!: OfferDto[];

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  supplyAt!: Date | null;

  @ApiProperty({ example: '0.00' })
  delivery!: string;

  @ApiProperty({ type: String, nullable: true })
  terms!: string | null;

  @ApiProperty({ example: 'Закупка посуды' })
  requestTitle!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  requestDeadline!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class CreateInvitationsResultDto {
  @ApiProperty({ example: 7 })
  requestVersion!: number;

  @ApiProperty({ type: () => [InvitationDto] })
  invitations!: InvitationDto[];
}

export class CreateInvitationsResponseDto {
  @ApiProperty({ type: () => CreateInvitationsResultDto })
  data!: CreateInvitationsResultDto;
}

export class InvitationResponseDto {
  @ApiProperty({ type: () => InvitationDto })
  data!: InvitationDto;
}

export class InvitationListResponseDto {
  @ApiProperty({ type: () => [InvitationDto] })
  data!: InvitationDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}
