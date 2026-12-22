import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RequestStatus } from '../../../generated/prisma/client.js';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';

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

export const REPORT_SORT_FIELDS = [
  'createdAt',
  'deadline',
  'title',
  'status',
  'budgetLimit',
] as const;
export type ReportSortField = (typeof REPORT_SORT_FIELDS)[number];

export const REPORT_DIRECTIONS = ['asc', 'desc'] as const;
export type ReportDirection = (typeof REPORT_DIRECTIONS)[number];

export class ReportFiltersDto {
  @ApiProperty({ format: 'date-time', description: 'Начало периода по дате создания заявки' })
  @IsISO8601({ strict: true }, { message: 'from должен быть датой ISO 8601' })
  from!: string;

  @ApiProperty({ format: 'date-time', description: 'Конец периода (не включая)' })
  @IsISO8601({ strict: true }, { message: 'to должен быть датой ISO 8601' })
  to!: string;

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

  @ApiPropertyOptional({ example: false, description: 'Только завершённые и архивные с приёмкой' })
  @IsOptional()
  @Transform(parseBoolean)
  @IsBoolean({ message: 'closedOnly должен быть true или false' })
  closedOnly?: boolean;
}

export class ReportsRequestsQueryDto extends ReportFiltersDto {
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

  @ApiPropertyOptional({ enum: REPORT_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(REPORT_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: ReportSortField;

  @ApiPropertyOptional({ enum: REPORT_DIRECTIONS, default: 'desc' })
  @IsOptional()
  @IsIn(REPORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: ReportDirection;
}

export class ReportsExportQueryDto extends ReportFiltersDto {
  @ApiProperty({ enum: ['csv', 'xlsx'], example: 'csv' })
  @IsIn(['csv', 'xlsx'], { message: 'format должен быть csv или xlsx' })
  format!: 'csv' | 'xlsx';
}

export class ReportRequestRowDto {
  @ApiProperty({ example: 'REQ-000001' })
  number!: string;

  @ApiProperty({ example: 'Конференция 2026' })
  eventName!: string;

  @ApiProperty({ example: 'Посуда для кофе-брейка' })
  title!: string;

  @ApiProperty({ enum: RequestStatus })
  status!: RequestStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  deadline!: Date;

  @ApiProperty({ example: 'Анна Организатор' })
  organizerName!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Борис Закупщик' })
  purchaserName!: string | null;

  @ApiProperty({ example: '10000.00' })
  budgetLimit!: string;

  @ApiProperty({ example: '936.50' })
  committed!: string;

  @ApiProperty({ example: '600.00' })
  paid!: string;

  @ApiProperty({ example: '336.50' })
  remainingToPay!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  acceptedAt!: Date | null;
}

export class ReportTotalsDto {
  @ApiProperty({ example: '10000.00' })
  budgetLimit!: string;

  @ApiProperty({ example: '936.50' })
  committed!: string;

  @ApiProperty({ example: '600.00' })
  paid!: string;

  @ApiProperty({ example: '336.50' })
  remainingToPay!: string;
}

export class ReportsRequestsResponseDto {
  @ApiProperty({ type: () => [ReportRequestRowDto] })
  data!: ReportRequestRowDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;

  @ApiProperty({ type: () => ReportTotalsDto })
  totals!: ReportTotalsDto;
}
