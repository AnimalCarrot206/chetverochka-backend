import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RequestStatus } from '../../../generated/prisma/client.js';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';
import { MONEY_INPUT_PATTERN } from '../../../common/validation.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

function parseBoolean({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  if (raw === 'true' || raw === true) {
    return true;
  }
  if (raw === 'false' || raw === false) {
    return false;
  }
  return raw;
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export const REQUEST_SORT_FIELDS = [
  'createdAt',
  'deadline',
  'title',
  'status',
  'budgetLimit',
] as const;
export type RequestSortField = (typeof REQUEST_SORT_FIELDS)[number];

export const FREE_REQUEST_SORT_FIELDS = ['createdAt', 'deadline', 'title'] as const;
export type FreeRequestSortField = (typeof FREE_REQUEST_SORT_FIELDS)[number];

export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export class RequestsQueryDto {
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

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'eventId должен быть UUID' })
  eventId?: string;

  @ApiPropertyOptional({ enum: RequestStatus })
  @IsOptional()
  @IsEnum(RequestStatus, { message: 'Недопустимый статус заявки' })
  status?: RequestStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'purchaserId должен быть UUID' })
  purchaserId?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Начало периода по createdAt' })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'from должен быть датой ISO 8601' })
  from?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Конец периода по createdAt' })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'to должен быть датой ISO 8601' })
  to?: string;

  @ApiPropertyOptional({ example: 'REQ-000001', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ enum: REQUEST_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(REQUEST_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: RequestSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'desc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class FreeRequestsQueryDto {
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

  @ApiPropertyOptional({ example: 'Стаканы', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Начало периода по deadline' })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'from должен быть датой ISO 8601' })
  from?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Конец периода по deadline' })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'to должен быть датой ISO 8601' })
  to?: string;

  @ApiPropertyOptional({ enum: FREE_REQUEST_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(FREE_REQUEST_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: FreeRequestSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'desc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class PageQueryDto {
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

export class CreateRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4', { message: 'eventId должен быть UUID' })
  eventId!: string;

  @ApiProperty({ example: 'Закупка посуды для конференции', maxLength: 255 })
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите название заявки' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  title!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-21T10:00:00.000Z' })
  @IsString({ message: 'deadline должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'deadline должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'deadline должен быть датой ISO 8601' })
  deadline!: string;

  @ApiProperty({ type: String, example: '50000.00', description: 'Лимит заявки строкой' })
  @IsString({ message: 'Лимит должен быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'Лимит должен быть числом с не более чем двумя знаками после запятой',
  })
  budgetLimit!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Примечание должно быть строкой' })
  @MaxLength(1000, { message: 'Примечание не может быть длиннее 1000 символов' })
  note?: string | null;
}

export class UpdateRequestDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ example: 'Закупка посуды', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  title?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsString({ message: 'deadline должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'deadline должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'deadline должен быть датой ISO 8601' })
  deadline?: string;

  @ApiPropertyOptional({ type: String, example: '50000.00' })
  @IsOptional()
  @IsString({ message: 'Лимит должен быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'Лимит должен быть числом с не более чем двумя знаками после запятой',
  })
  budgetLimit?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Примечание должно быть строкой' })
  @MaxLength(1000, { message: 'Примечание не может быть длиннее 1000 символов' })
  note?: string | null;
}

export class RequestVersionDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class RequestReasonDto extends RequestVersionDto {
  @ApiProperty({ example: 'Изменение состава позиций', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Причина должна быть строкой' })
  @IsNotEmpty({ message: 'Укажите причину' })
  @MaxLength(1000, { message: 'Причина не может быть длиннее 1000 символов' })
  reason!: string;
}

export class DeleteRequestQueryDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class CreateItemDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ format: 'uuid', description: 'Товар каталога' })
  @IsOptional()
  @IsUUID('4', { message: 'productId должен быть UUID' })
  productId?: string;

  @ApiPropertyOptional({ example: 'Стаканы', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'categoryId должен быть UUID' })
  categoryId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'unitId должен быть UUID' })
  unitId?: string;

  @ApiProperty({ type: String, example: '50', description: 'Количество строкой, DECIMAL 12,3' })
  @IsString({ message: 'Количество должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите количество' })
  quantity!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Характеристики должны быть строкой' })
  @MaxLength(1000, { message: 'Характеристики не могут быть длиннее 1000 символов' })
  details?: string | null;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean({ message: 'allowDuplicate должен быть true или false' })
  allowDuplicate?: boolean;
}

export class UpdateItemDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'productId должен быть UUID' })
  productId?: string;

  @ApiPropertyOptional({ example: 'Стаканы', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'categoryId должен быть UUID' })
  categoryId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'unitId должен быть UUID' })
  unitId?: string;

  @ApiPropertyOptional({ type: String, example: '50' })
  @IsOptional()
  @IsString({ message: 'Количество должно быть строкой' })
  @IsNotEmpty({ message: 'Количество не может быть пустым' })
  quantity?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Характеристики должны быть строкой' })
  @MaxLength(1000, { message: 'Характеристики не могут быть длиннее 1000 символов' })
  details?: string | null;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean({ message: 'allowDuplicate должен быть true или false' })
  allowDuplicate?: boolean;
}

export class DeleteItemQueryDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заявки' })
  @Type(() => Number)
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class ImportRequestBodyDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заявки' })
  @Type(() => Number)
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(parseBoolean)
  @IsBoolean({ message: 'allowDuplicate должен быть true или false' })
  allowDuplicate?: boolean;
}

export class CreateCommentDto {
  @ApiProperty({ example: 'Уточните, пожалуйста, цвет стаканов', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Текст комментария должен быть строкой' })
  @IsNotEmpty({ message: 'Укажите текст комментария' })
  @MaxLength(1000, { message: 'Комментарий не может быть длиннее 1000 символов' })
  text!: string;
}

export class RequestItemDto {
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

export class RequestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'REQ-000001' })
  number!: string;

  @ApiProperty({ format: 'uuid' })
  eventId!: string;

  @ApiProperty({ example: 'Закупка посуды' })
  title!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  deadline!: Date;

  @ApiProperty({ example: '50000.00' })
  budgetLimit!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  purchaserId!: string | null;

  @ApiProperty({ enum: RequestStatus, example: RequestStatus.DRAFT })
  status!: RequestStatus;

  @ApiProperty({ example: 1 })
  round!: number;

  @ApiProperty({ example: 0 })
  revisionNo!: number;

  @ApiProperty({ example: '0.00' })
  committed!: string;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class RequestCardDto extends RequestDto {
  @ApiProperty({ type: () => [RequestItemDto] })
  items!: RequestItemDto[];
}

export class QueueRequestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'REQ-000001' })
  number!: string;

  @ApiProperty({ example: 'Закупка посуды' })
  title!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  deadline!: Date;

  @ApiProperty({ example: 3 })
  itemCount!: number;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class CommentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ format: 'uuid' })
  authorId!: string;

  @ApiProperty({ example: 'Уточните цвет' })
  text!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class HistoryEntryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  actorId!: string | null;

  @ApiProperty({ example: 'PurchaseRequest' })
  entity!: string;

  @ApiProperty({ format: 'uuid' })
  entityId!: string;

  @ApiProperty({ example: 'submit' })
  action!: string;

  @ApiProperty({ type: 'object', additionalProperties: true })
  changes!: Record<string, unknown>;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ example: 'trace-id' })
  traceId!: string;
}

export class RequestResponseDto {
  @ApiProperty({ type: () => RequestCardDto })
  data!: RequestCardDto;
}

export class RequestListResponseDto {
  @ApiProperty({ type: () => [RequestDto] })
  data!: RequestDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class QueueRequestListResponseDto {
  @ApiProperty({ type: () => [QueueRequestDto] })
  data!: QueueRequestDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class CommentResponseDto {
  @ApiProperty({ type: () => CommentDto })
  data!: CommentDto;
}

export class CommentListResponseDto {
  @ApiProperty({ type: () => [CommentDto] })
  data!: CommentDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class HistoryListResponseDto {
  @ApiProperty({ type: () => [HistoryEntryDto] })
  data!: HistoryEntryDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}
