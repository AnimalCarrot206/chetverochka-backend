import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DecisionKind } from '../../../generated/prisma/client.js';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';
import { RequestCardDto } from '../../requests/dto/request.dto.js';

export class EstimateDto {
  @ApiProperty({ type: [String], format: 'uuid', maxItems: 500 })
  @IsArray({ message: 'offerIds должен быть массивом' })
  @ArrayMaxSize(500, { message: 'Не более 500 предложений за раз' })
  @ArrayUnique({ message: 'offerIds не должны повторяться' })
  @IsUUID('4', { each: true, message: 'offerIds должен содержать UUID' })
  offerIds!: string[];
}

export class ReviewDto extends EstimateDto {
  @ApiProperty({ example: 6, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class RevisionListQueryDto {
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

export class ComparisonOfferDto {
  @ApiProperty({ format: 'uuid' })
  offerId!: string;

  @ApiProperty({ format: 'uuid' })
  supplierId!: string;

  @ApiProperty({ example: 'Поставщик А' })
  name!: string;

  @ApiProperty({ example: '125.50' })
  price!: string;

  @ApiProperty({ example: '376.50' })
  subtotal!: string;

  @ApiProperty({ example: '100.00' })
  delivery!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  supplyAt!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  terms!: string | null;

  @ApiProperty({ example: true })
  isMin!: boolean;
}

export class ComparisonItemDto {
  @ApiProperty({ format: 'uuid' })
  itemId!: string;

  @ApiProperty({ example: 'Стаканы' })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  details!: string | null;

  @ApiProperty({ example: 'шт' })
  unitCode!: string;

  @ApiProperty({ example: '3.000' })
  quantity!: string;

  @ApiProperty({ type: String, example: '125.50', nullable: true })
  minPrice!: string | null;

  @ApiProperty({ type: () => [ComparisonOfferDto] })
  offers!: ComparisonOfferDto[];
}

export class ComparisonDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ example: 6 })
  version!: number;

  @ApiProperty({ example: 1 })
  round!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  deadline!: Date;

  @ApiProperty({ example: '1000.00' })
  budgetLimit!: string;

  @ApiProperty({ type: () => [ComparisonItemDto] })
  items!: ComparisonItemDto[];
}

export class SnapshotLineDto {
  @ApiProperty({ format: 'uuid' })
  itemId!: string;

  @ApiProperty({ format: 'uuid' })
  offerId!: string;

  @ApiProperty({ example: 'Стаканы' })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  details!: string | null;

  @ApiProperty({ example: 'шт' })
  unitCode!: string;

  @ApiProperty({ example: '3.000' })
  quantity!: string;

  @ApiProperty({ example: '125.50' })
  price!: string;

  @ApiProperty({ example: '376.50' })
  subtotal!: string;
}

export class SnapshotGroupDto {
  @ApiProperty({ format: 'uuid' })
  supplierId!: string;

  @ApiProperty({ example: 'Поставщик А' })
  supplierName!: string;

  @ApiProperty({ example: 'Москва, склад 1' })
  pickup!: string;

  @ApiProperty({ example: '100.00' })
  delivery!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  supplyAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  terms!: string | null;

  @ApiProperty({ type: () => [SnapshotLineDto] })
  lines!: SnapshotLineDto[];

  @ApiProperty({ example: '636.50' })
  total!: string;
}

export class SnapshotDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ example: 1 })
  round!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  deadline!: string;

  @ApiProperty({ example: '1000.00' })
  budgetLimit!: string;

  @ApiProperty({ type: () => [SnapshotGroupDto] })
  groups!: SnapshotGroupDto[];

  @ApiProperty({ example: '936.50' })
  total!: string;
}

export class EstimateResultDto {
  @ApiProperty({ type: () => SnapshotDto })
  snapshot!: SnapshotDto;

  @ApiProperty({ example: '936.50' })
  total!: string;

  @ApiProperty({ example: '1000.00' })
  requestLimit!: string;

  @ApiProperty({ example: '63.50' })
  requestRemaining!: string;

  @ApiProperty({ example: false })
  requestExceeded!: boolean;

  @ApiProperty({ example: '1000.00' })
  eventLimit!: string;

  @ApiProperty({ example: '0.00' })
  eventCommitted!: string;

  @ApiProperty({ example: '936.50' })
  eventRequired!: string;

  @ApiProperty({ example: '63.50' })
  eventRemaining!: string;

  @ApiProperty({ example: '63.50' })
  remaining!: string;

  @ApiProperty({ example: false })
  eventExceeded!: boolean;

  @ApiProperty({ example: true })
  complete!: boolean;

  @ApiProperty({ type: [String], format: 'uuid' })
  missingItemIds!: string[];
}

export class EstimateResponseDto {
  @ApiProperty({ type: () => EstimateResultDto })
  data!: EstimateResultDto;
}

export class ComparisonResponseDto {
  @ApiProperty({ type: () => ComparisonDto })
  data!: ComparisonDto;
}

export class RevisionDecisionDto {
  @ApiProperty({ enum: DecisionKind, example: DecisionKind.APPROVE })
  kind!: DecisionKind;

  @ApiProperty({ format: 'uuid' })
  actorId!: string;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class RevisionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ example: 1 })
  number!: number;

  @ApiProperty({ type: () => SnapshotDto })
  snapshot!: SnapshotDto;

  @ApiProperty({ example: '936.50' })
  total!: string;

  @ApiProperty({ format: 'uuid' })
  authorId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: () => [RevisionDecisionDto] })
  decisions!: RevisionDecisionDto[];
}

export class ReviewResultDto {
  @ApiProperty({ type: () => RevisionDto })
  revision!: RevisionDto;

  @ApiProperty({ type: () => RequestCardDto })
  request!: RequestCardDto;
}

export class ReviewResponseDto {
  @ApiProperty({ type: () => ReviewResultDto })
  data!: ReviewResultDto;
}

export class RevisionResponseDto {
  @ApiProperty({ type: () => RevisionDto })
  data!: RevisionDto;
}

export class RevisionListResponseDto {
  @ApiProperty({ type: () => [RevisionDto] })
  data!: RevisionDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}
