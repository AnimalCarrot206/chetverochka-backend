import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ListMetaDto } from '../../../common/dto/list-meta.dto.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export const SUPPLIER_SORT_FIELDS = ['name'] as const;
export type SupplierSortField = (typeof SUPPLIER_SORT_FIELDS)[number];

export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export class SuppliersQueryDto {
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

  @ApiPropertyOptional({ example: 'поставщик', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ enum: SUPPLIER_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(SUPPLIER_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: SupplierSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'asc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class UpdateSupplierMeDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия профиля поставщика' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ example: 'ООО «Поставщик»', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name?: string;

  @ApiPropertyOptional({ example: 'г. Москва, ул. Складская, д. 1', maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Адрес должен быть строкой' })
  @IsNotEmpty({ message: 'Адрес не может быть пустым' })
  @MaxLength(500, { message: 'Адрес не может быть длиннее 500 символов' })
  pickupAddress?: string;
}

export class SupplierOptionDto {
  @ApiProperty({ example: '20000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'ООО «Поставщик»' })
  name!: string;
}

export class SupplierDto {
  @ApiProperty({ example: '20000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'ООО «Поставщик»' })
  name!: string;

  @ApiProperty({ example: 'г. Москва, ул. Складская, д. 1' })
  pickupAddress!: string;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class SupplierListResponseDto {
  @ApiProperty({ type: () => [SupplierOptionDto] })
  data!: SupplierOptionDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class SupplierResponseDto {
  @ApiProperty({ type: () => SupplierDto })
  data!: SupplierDto;
}
