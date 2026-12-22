import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EventStatus } from '../../../generated/prisma/client.js';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';
import { MONEY_INPUT_PATTERN } from '../../../common/validation.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export const EVENT_SORT_FIELDS = [
  'createdAt',
  'startAt',
  'endAt',
  'name',
  'status',
  'budget',
] as const;
export type EventSortField = (typeof EVENT_SORT_FIELDS)[number];

export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export class EventsQueryDto {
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

  @ApiPropertyOptional({ enum: EventStatus, example: EventStatus.PLANNING })
  @IsOptional()
  @IsEnum(EventStatus, { message: 'Недопустимый статус мероприятия' })
  status?: EventStatus;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Начало периода по startAt (включительно)',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'from должен быть датой ISO 8601' })
  from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Конец периода по startAt (исключительно)',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'to должен быть датой ISO 8601' })
  to?: string;

  @ApiPropertyOptional({ example: 'конференция', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ enum: EVENT_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(EVENT_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: EventSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'desc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class CreateEventDto {
  @ApiProperty({ example: 'Ежегодная конференция', maxLength: 255 })
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите название' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name!: string;

  @ApiProperty({ example: 'Конференция', maxLength: 100 })
  @Transform(trimString)
  @IsString({ message: 'Тип должен быть строкой' })
  @IsNotEmpty({ message: 'Укажите тип мероприятия' })
  @MaxLength(100, { message: 'Тип не может быть длиннее 100 символов' })
  type!: string;

  @ApiProperty({ example: 'г. Москва, ул. Примерная, д. 1', maxLength: 500 })
  @Transform(trimString)
  @IsString({ message: 'Место должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите место проведения' })
  @MaxLength(500, { message: 'Место не может быть длиннее 500 символов' })
  location!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-20T09:00:00.000Z' })
  @IsString({ message: 'startAt должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'startAt должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'startAt должен быть датой ISO 8601' })
  startAt!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-21T18:00:00.000Z' })
  @IsString({ message: 'endAt должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'endAt должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'endAt должен быть датой ISO 8601' })
  endAt!: string;

  @ApiProperty({ type: String, example: '150000.00', description: 'Бюджет строкой, DECIMAL 16,2' })
  @IsString({ message: 'Бюджет должен быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'Бюджет должен быть положительным числом с не более чем двумя знаками после запятой',
  })
  budget!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Описание должно быть строкой' })
  @MaxLength(1000, { message: 'Описание не может быть длиннее 1000 символов' })
  description?: string | null;
}

export class UpdateEventDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия мероприятия' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ example: 'Ежегодная конференция', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name?: string;

  @ApiPropertyOptional({ example: 'Конференция', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Тип должен быть строкой' })
  @IsNotEmpty({ message: 'Тип не может быть пустым' })
  @MaxLength(100, { message: 'Тип не может быть длиннее 100 символов' })
  type?: string;

  @ApiPropertyOptional({ example: 'г. Москва, ул. Примерная, д. 1', maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Место должно быть строкой' })
  @IsNotEmpty({ message: 'Место не может быть пустым' })
  @MaxLength(500, { message: 'Место не может быть длиннее 500 символов' })
  location?: string;

  @ApiPropertyOptional({ format: 'date-time', example: '2026-12-20T09:00:00.000Z' })
  @IsOptional()
  @IsString({ message: 'startAt должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'startAt должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'startAt должен быть датой ISO 8601' })
  startAt?: string;

  @ApiPropertyOptional({ format: 'date-time', example: '2026-12-21T18:00:00.000Z' })
  @IsOptional()
  @IsString({ message: 'endAt должен быть строкой' })
  @Matches(ISO_DATE_TIME, { message: 'endAt должен быть датой ISO 8601 с часовым поясом' })
  @IsISO8601({ strict: true }, { message: 'endAt должен быть датой ISO 8601' })
  endAt?: string;

  @ApiPropertyOptional({ type: String, example: '150000.00' })
  @IsOptional()
  @IsString({ message: 'Бюджет должен быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'Бюджет должен быть числом с не более чем двумя знаками после запятой',
  })
  budget?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Описание должно быть строкой' })
  @MaxLength(1000, { message: 'Описание не может быть длиннее 1000 символов' })
  description?: string | null;
}

export class EventVersionDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия мероприятия' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class CancelEventDto extends EventVersionDto {
  @ApiProperty({ example: 'Отмена из-за погодных условий', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Причина должна быть строкой' })
  @IsNotEmpty({ message: 'Укажите причину отмены' })
  @MaxLength(1000, { message: 'Причина не может быть длиннее 1000 символов' })
  reason!: string;
}

export class DeleteEventQueryDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия мероприятия' })
  @Type(() => Number)
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class EventDto {
  @ApiProperty({ example: '50000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: '10000000-0000-4000-8000-000000000001' })
  organizerId!: string;

  @ApiProperty({ example: 'Ежегодная конференция' })
  name!: string;

  @ApiProperty({ example: 'Конференция' })
  type!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Описание мероприятия' })
  description!: string | null;

  @ApiProperty({ example: 'г. Москва, ул. Примерная, д. 1' })
  location!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  startAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  endAt!: Date;

  @ApiProperty({ example: '150000.00' })
  budget!: string;

  @ApiProperty({ example: '0.00' })
  committed!: string;

  @ApiProperty({ example: '150000.00' })
  remaining!: string;

  @ApiProperty({ example: '0.00' })
  paid!: string;

  @ApiProperty({ enum: EventStatus, example: EventStatus.PLANNING })
  status!: EventStatus;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class EventResponseDto {
  @ApiProperty({ type: () => EventDto })
  data!: EventDto;
}

export class EventListResponseDto {
  @ApiProperty({ type: () => [EventDto] })
  data!: EventDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}
