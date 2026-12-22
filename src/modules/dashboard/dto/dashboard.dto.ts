import { Transform, type TransformFnParams } from 'class-transformer';
import { IsISO8601, IsOptional, IsUUID } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export class DashboardQueryDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Начало периода включительно (ISO 8601)',
  })
  @IsOptional()
  @Transform(trimString)
  @IsISO8601({}, { message: 'from должен быть датой ISO 8601' })
  from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Конец периода исключительно (ISO 8601)',
  })
  @IsOptional()
  @Transform(trimString)
  @IsISO8601({}, { message: 'to должен быть датой ISO 8601' })
  to?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Фильтр по мероприятию организатора' })
  @IsOptional()
  @IsUUID('all', { message: 'eventId должен быть UUID' })
  eventId?: string;
}

export class DashboardCounterDto {
  @ApiProperty({ example: 'freeRequests' })
  key!: string;

  @ApiProperty({ example: 'Свободные заявки' })
  label!: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 3,
    description: 'Количество, если счётчик количественный',
  })
  count!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '1250.00',
    description: 'Сумма в рублях строкой, если счётчик денежный',
  })
  amount!: string | null;
}

export class DashboardTaskDto {
  @ApiProperty({ example: '50000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'request' })
  kind!: string;

  @ApiProperty({ example: 'Закупка посуды для конференции' })
  title!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Конференция 2026' })
  subtitle!: string | null;

  @ApiProperty({ example: 'NEW' })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deadline!: Date | null;

  @ApiProperty({ example: '/requests/50000000-0000-4000-8000-000000000001' })
  path!: string;
}

export class DashboardRecentDto {
  @ApiProperty({ example: '40000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'registration.approved' })
  type!: string;

  @ApiProperty({ example: 'Регистрация одобрена.' })
  text!: string;

  @ApiProperty({ type: String, nullable: true, example: '/' })
  path!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class DashboardSpendingDto {
  @ApiProperty({ example: '60000000-0000-4000-8000-000000000001' })
  eventId!: string;

  @ApiProperty({ example: 'Конференция 2026' })
  eventName!: string;

  @ApiProperty({ example: '100000.00' })
  budget!: string;

  @ApiProperty({ example: '42500.00' })
  committed!: string;

  @ApiProperty({ example: '15000.00' })
  paid!: string;

  @ApiProperty({ example: '57500.00' })
  remaining!: string;
}

export class DashboardDataDto {
  @ApiProperty({
    example: 'ORGANIZER',
    enum: ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER', 'ADMIN'],
  })
  role!: string;

  @ApiProperty({ type: () => [DashboardCounterDto] })
  counters!: DashboardCounterDto[];

  @ApiProperty({ type: () => [DashboardTaskDto] })
  tasks!: DashboardTaskDto[];

  @ApiProperty({ type: () => [DashboardRecentDto] })
  recent!: DashboardRecentDto[];

  @ApiProperty({ type: () => [DashboardSpendingDto] })
  spending!: DashboardSpendingDto[];
}

export class DashboardResponseDto {
  @ApiProperty({ type: () => DashboardDataDto })
  data!: DashboardDataDto;
}
