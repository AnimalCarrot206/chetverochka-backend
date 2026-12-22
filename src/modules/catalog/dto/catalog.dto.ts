import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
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

export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

export const CATEGORY_SORT_FIELDS = ['name', 'active', 'version'] as const;
export type CategorySortField = (typeof CATEGORY_SORT_FIELDS)[number];

export const UNIT_SORT_FIELDS = ['code', 'name', 'fractional', 'active', 'version'] as const;
export type UnitSortField = (typeof UNIT_SORT_FIELDS)[number];

export const PRODUCT_SORT_FIELDS = ['name', 'categoryId', 'version'] as const;
export type ProductSortField = (typeof PRODUCT_SORT_FIELDS)[number];

export class CategoriesQueryDto {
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

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(parseBoolean)
  @IsBoolean({ message: 'active должен быть true или false' })
  active?: boolean;

  @ApiPropertyOptional({ example: 'посуда', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ enum: CATEGORY_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(CATEGORY_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: CategorySortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'asc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class CreateCategoryDto {
  @ApiProperty({ example: 'Посуда', maxLength: 255 })
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите название категории' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name!: string;
}

export class UpdateCategoryDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия категории' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ example: 'Посуда', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean({ message: 'active должен быть true или false' })
  active?: boolean;
}

export class CategoryDto {
  @ApiProperty({ example: '60000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'Посуда' })
  name!: string;

  @ApiProperty({ example: true })
  active!: boolean;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class CategoryResponseDto {
  @ApiProperty({ type: () => CategoryDto })
  data!: CategoryDto;
}

export class CategoryListResponseDto {
  @ApiProperty({ type: () => [CategoryDto] })
  data!: CategoryDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class UnitsQueryDto {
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

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(parseBoolean)
  @IsBoolean({ message: 'active должен быть true или false' })
  active?: boolean;

  @ApiPropertyOptional({ example: 'шт', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ enum: UNIT_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(UNIT_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: UnitSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'asc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class CreateUnitDto {
  @ApiProperty({ example: 'шт', maxLength: 20 })
  @Transform(trimString)
  @IsString({ message: 'Код должен быть строкой' })
  @IsNotEmpty({ message: 'Укажите код единицы' })
  @MaxLength(20, { message: 'Код не может быть длиннее 20 символов' })
  code!: string;

  @ApiProperty({ example: 'Штука', maxLength: 100 })
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите название единицы' })
  @MaxLength(100, { message: 'Название не может быть длиннее 100 символов' })
  name!: string;

  @ApiProperty({ example: false })
  @IsBoolean({ message: 'fractional должен быть true или false' })
  fractional!: boolean;
}

export class UpdateUnitDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия единицы' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ example: 'Штука', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  @MaxLength(100, { message: 'Название не может быть длиннее 100 символов' })
  name?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean({ message: 'active должен быть true или false' })
  active?: boolean;
}

export class UnitDto {
  @ApiProperty({ example: '70000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'шт' })
  code!: string;

  @ApiProperty({ example: 'Штука' })
  name!: string;

  @ApiProperty({ example: false })
  fractional!: boolean;

  @ApiProperty({ example: true })
  active!: boolean;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class UnitResponseDto {
  @ApiProperty({ type: () => UnitDto })
  data!: UnitDto;
}

export class UnitListResponseDto {
  @ApiProperty({ type: () => [UnitDto] })
  data!: UnitDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}

export class ProductsQueryDto {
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
  @IsUUID('all', { message: 'categoryId должен быть UUID' })
  categoryId?: string;

  @ApiPropertyOptional({ example: 'стакан', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'q должен быть строкой' })
  @MaxLength(100, { message: 'q не может быть длиннее 100 символов' })
  q?: string;

  @ApiPropertyOptional({ enum: PRODUCT_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(PRODUCT_SORT_FIELDS, { message: 'Недопустимое поле сортировки' })
  sort?: ProductSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'asc' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS, { message: 'direction должен быть asc или desc' })
  direction?: SortDirection;
}

export class CreateProductDto {
  @ApiProperty({ example: 'Стакан бумажный', maxLength: 255 })
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Укажите название товара' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'categoryId должен быть UUID' })
  categoryId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'unitId должен быть UUID' })
  unitId!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Описание должно быть строкой' })
  @MaxLength(1000, { message: 'Описание не может быть длиннее 1000 символов' })
  details?: string | null;
}

export class UpdateProductDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия товара' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiPropertyOptional({ example: 'Стакан бумажный', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Название должно быть строкой' })
  @IsNotEmpty({ message: 'Название не может быть пустым' })
  @MaxLength(255, { message: 'Название не может быть длиннее 255 символов' })
  name?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'categoryId должен быть UUID' })
  categoryId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'unitId должен быть UUID' })
  unitId?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Описание должно быть строкой' })
  @MaxLength(1000, { message: 'Описание не может быть длиннее 1000 символов' })
  details?: string | null;
}

export class DeleteProductQueryDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия товара' })
  @Type(() => Number)
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;
}

export class ProductDto {
  @ApiProperty({ example: '80000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'Стакан бумажный' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, example: '200 мл' })
  details!: string | null;

  @ApiProperty({ example: '60000000-0000-4000-8000-000000000001' })
  categoryId!: string;

  @ApiProperty({ example: '70000000-0000-4000-8000-000000000001' })
  unitId!: string;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class ProductResponseDto {
  @ApiProperty({ type: () => ProductDto })
  data!: ProductDto;
}

export class ProductListResponseDto {
  @ApiProperty({ type: () => [ProductDto] })
  data!: ProductDto[];

  @ApiProperty({ type: () => ListMetaDto })
  meta!: ListMetaDto;
}
