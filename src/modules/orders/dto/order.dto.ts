import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsISO8601, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus } from '../../../generated/prisma/client.js';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';

export class CreateOrdersDto {
  @ApiProperty({ example: 8, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ example: 1, description: 'Номер утверждённой версии сметы' })
  @IsInt({ message: 'revisionNo должен быть целым числом' })
  @Min(1, { message: 'revisionNo должен быть не меньше 1' })
  revisionNo!: number;
}

export class OrdersQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: 'requestId должен быть UUID' })
  requestId?: string;

  @ApiPropertyOptional({ enum: OrderStatus })
  @IsOptional()
  @IsEnum(OrderStatus, { message: 'Недопустимый статус заказа' })
  status?: OrderStatus;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'from должен быть датой ISO 8601' })
  from?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'to должен быть датой ISO 8601' })
  to?: string;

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

export class OrderLineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Стаканы' })
  name!: string;

  @ApiProperty({ example: 'шт' })
  unitCode!: string;

  @ApiProperty({ example: '3.000' })
  quantity!: string;

  @ApiPropertyOptional({ example: '125.50', description: 'Не возвращается курьеру' })
  price?: string;

  @ApiPropertyOptional({ example: '376.50', description: 'Не возвращается курьеру' })
  subtotal?: string;
}

export class OrderDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  revisionId!: string;

  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ format: 'uuid' })
  supplierId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  courierId!: string | null;

  @ApiProperty({ example: 'Москва, склад 1' })
  pickup!: string;

  @ApiProperty({ example: 'Москва, зал А' })
  destination!: string;

  @ApiPropertyOptional({ example: '100.00', description: 'Не возвращается курьеру' })
  delivery?: string;

  @ApiPropertyOptional({ example: '636.50', description: 'Не возвращается курьеру' })
  total?: string;

  @ApiProperty({ enum: OrderStatus, example: OrderStatus.AWAITING_PAYMENT })
  status!: OrderStatus;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Не возвращается курьеру',
  })
  paidAt?: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: () => [OrderLineDto] })
  lines!: OrderLineDto[];
}

export class CreateOrdersResultDto {
  @ApiProperty({ type: () => [OrderDto] })
  orders!: OrderDto[];

  @ApiProperty({ example: 9 })
  requestVersion!: number;
}

export class CreateOrdersResponseDto {
  @ApiProperty({ type: () => CreateOrdersResultDto })
  data!: CreateOrdersResultDto;
}

export class OrderListResponseDto {
  @ApiProperty({ type: () => [OrderDto] })
  data!: OrderDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class OrderResponseDto {
  @ApiProperty({ type: () => OrderDto })
  data!: OrderDto;
}
