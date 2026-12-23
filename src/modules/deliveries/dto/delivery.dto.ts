import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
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
import { IssueKind, ParcelStatus } from '../../../generated/prisma/client.js';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';
import { OrderDto } from '../../orders/dto/order.dto.js';

export class PackOrderDto {
  @ApiProperty({ example: 2, description: 'Актуальная версия заказа' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class ParcelLineAllocationDto {
  @ApiProperty({ format: 'uuid', description: 'Строка заказа' })
  @IsUUID('4', { message: 'orderLineId должен быть UUID' })
  orderLineId!: string;

  @ApiProperty({ example: '2.000', description: 'Количество в посылке (DECIMAL 12,3 строкой)' })
  @IsString({ message: 'Количество должно быть строкой' })
  @Matches(/^\d{1,9}(\.\d{1,3})?$/, {
    message:
      'Количество должно быть положительным числом с не более чем тремя знаками после запятой',
  })
  quantity!: string;
}

export class ParcelAllocationDto {
  @ApiProperty({ type: () => [ParcelLineAllocationDto] })
  @IsArray({ message: 'lines должен быть массивом' })
  @ArrayMinSize(1, { message: 'Посылка не может быть пустой' })
  @ValidateNested({ each: true })
  @Type(() => ParcelLineAllocationDto)
  lines!: ParcelLineAllocationDto[];
}

export class ReadyOrderDto {
  @ApiProperty({ example: 3, description: 'Актуальная версия заказа' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ type: () => [ParcelAllocationDto] })
  @IsArray({ message: 'parcels должен быть массивом' })
  @ArrayMinSize(1, { message: 'Нужна хотя бы одна посылка' })
  @ValidateNested({ each: true })
  @Type(() => ParcelAllocationDto)
  parcels!: ParcelAllocationDto[];
}

export class VersionDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия объекта' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export class CreateIssueDto {
  @ApiProperty({ example: 2, description: 'Актуальная версия посылки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ enum: IssueKind, example: IssueKind.DAMAGED })
  @IsEnum(IssueKind, { message: 'Недопустимый тип проблемы' })
  kind!: IssueKind;

  @ApiProperty({ example: 'Повреждена упаковка', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Комментарий должен быть строкой' })
  @MaxLength(1000, { message: 'Комментарий не должен превышать 1000 символов' })
  comment!: string;
}

export class ResolveIssueDto {
  @ApiProperty({ example: 3, description: 'Актуальная версия посылки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ example: 'Поставщик заменил повреждённую позицию', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Описание урегулирования должно быть строкой' })
  @MaxLength(1000, { message: 'Описание урегулирования не должно превышать 1000 символов' })
  resolution!: string;
}

export class FreeOrdersQueryDto {
  @ApiPropertyOptional({ example: 'склад', maxLength: 100 })
  @IsOptional()
  @IsString()
  q?: string;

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

export class ParcelLineDto {
  @ApiProperty({ format: 'uuid' })
  orderLineId!: string;

  @ApiProperty({ example: 'Стаканы' })
  name!: string;

  @ApiProperty({ example: 'шт' })
  unitCode!: string;

  @ApiProperty({ example: '2.000' })
  quantity!: string;
}

export class IssueDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  parcelId!: string;

  @ApiProperty({ format: 'uuid' })
  actorId!: string;

  @ApiProperty({ enum: IssueKind, example: IssueKind.DAMAGED })
  kind!: IssueKind;

  @ApiProperty({ example: 'Повреждена упаковка' })
  comment!: string;

  @ApiProperty({ type: String, nullable: true, example: null })
  resolution!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt!: Date | null;
}

export class ParcelDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ example: 1 })
  number!: number;

  @ApiProperty({ enum: ParcelStatus, example: ParcelStatus.PREPARED })
  status!: ParcelStatus;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pickedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deliveredAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  acceptedAt!: Date | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  acceptedById!: string | null;

  @ApiProperty({ type: () => [ParcelLineDto] })
  lines!: ParcelLineDto[];

  @ApiProperty({ type: () => [IssueDto] })
  issues!: IssueDto[];
}

export class OrderWithParcelsDto extends OrderDto {
  @ApiProperty({ type: () => [ParcelDto] })
  parcels!: ParcelDto[];
}

export class OrderWithParcelsResponseDto {
  @ApiProperty({ type: () => OrderWithParcelsDto })
  data!: OrderWithParcelsDto;
}

export class ReleaseOrderResultDto {
  @ApiProperty({ example: true })
  ok!: boolean;
}

export class ReleaseOrderResponseDto {
  @ApiProperty({ type: () => ReleaseOrderResultDto })
  data!: ReleaseOrderResultDto;
}

export class QueueOrderDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Москва, склад 1' })
  pickup!: string;

  @ApiProperty({ example: 'Москва, зал А' })
  destination!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  deadline!: Date;

  @ApiProperty({ example: 2 })
  parcelCount!: number;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class FreeOrdersResponseDto {
  @ApiProperty({ type: () => [QueueOrderDto] })
  data!: QueueOrderDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class DeliveryStopDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ type: [String], format: 'uuid' })
  parcelIds!: string[];

  @ApiProperty({ enum: ['PICKUP', 'DELIVERY'], example: 'PICKUP' })
  kind!: 'PICKUP' | 'DELIVERY';

  @ApiProperty({ example: 'Москва, склад 1' })
  address!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  deadline!: Date;
}

export class DeliveryRouteDto {
  @ApiProperty({ type: () => [DeliveryStopDto] })
  stops!: DeliveryStopDto[];
}

export class DeliveryRouteResponseDto {
  @ApiProperty({ type: () => DeliveryRouteDto })
  data!: DeliveryRouteDto;
}

export class ParcelListResponseDto {
  @ApiProperty({ type: () => [ParcelDto] })
  data!: ParcelDto[];
}

export class ParcelResponseDto {
  @ApiProperty({ type: () => ParcelDto })
  data!: ParcelDto;
}
