import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { requireActor } from '../../common/access.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  CategoriesQueryDto,
  CategoryListResponseDto,
  CategoryResponseDto,
  CreateCategoryDto,
  CreateProductDto,
  CreateUnitDto,
  DeleteProductQueryDto,
  ProductListResponseDto,
  ProductResponseDto,
  ProductsQueryDto,
  UnitListResponseDto,
  UnitResponseDto,
  UnitsQueryDto,
  UpdateCategoryDto,
  UpdateProductDto,
  UpdateUnitDto,
} from './dto/catalog.dto.js';
import {
  CreateCategoryCommand,
  CreateProductCommand,
  CreateUnitCommand,
  DeleteProductCommand,
  UpdateCategoryCommand,
  UpdateProductCommand,
  UpdateUnitCommand,
  type CategoryView,
  type ProductView,
  type UnitView,
} from './catalog.commands.js';
import {
  GetProductQuery,
  ListCategoriesQuery,
  ListProductsQuery,
  ListUnitsQuery,
  type CategoryListResult,
  type ProductListResult,
  type UnitListResult,
} from './catalog.queries.js';

const CATALOG_READ_ROLES = ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'ADMIN'] as const;

@ApiTags('catalog')
@ApiBearerAuth('bearer')
@Controller('categories')
export class CategoriesController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'categoriesList', summary: 'Список категорий' })
  @ApiOkResponse({ type: CategoryListResponseDto, description: 'Список категорий' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Каталог недоступен роли' })
  list(
    @Query() query: CategoriesQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<CategoryListResult> {
    const actor = requireActor(request, CATALOG_READ_ROLES);
    return this.queryBus.execute<ListCategoriesQuery, CategoryListResult>(
      new ListCategoriesQuery(actor.role, query),
    );
  }

  @Post()
  @ApiOperation({ operationId: 'categoriesCreate', summary: 'Создать категорию' })
  @ApiCreatedResponse({ type: CategoryResponseDto, description: 'Категория создана' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Категория уже существует' })
  create(
    @Body() dto: CreateCategoryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: CategoryView }> {
    const actor = requireActor(request, ['ADMIN']);
    return this.commandBus
      .execute<CreateCategoryCommand, CategoryView>(new CreateCategoryCommand(actor.role, dto))
      .then((data) => ({ data }));
  }

  @Patch(':id')
  @ApiOperation({ operationId: 'categoriesUpdate', summary: 'Изменить категорию' })
  @ApiOkResponse({ type: CategoryResponseDto, description: 'Категория обновлена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Категория не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или дубликат названия',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCategoryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: CategoryView }> {
    const actor = requireActor(request, ['ADMIN']);
    return this.commandBus
      .execute<UpdateCategoryCommand, CategoryView>(new UpdateCategoryCommand(actor.role, id, dto))
      .then((data) => ({ data }));
  }
}

@ApiTags('catalog')
@ApiBearerAuth('bearer')
@Controller('units')
export class UnitsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'unitsList', summary: 'Список единиц измерения' })
  @ApiOkResponse({ type: UnitListResponseDto, description: 'Список единиц измерения' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Каталог недоступен роли' })
  list(
    @Query() query: UnitsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<UnitListResult> {
    const actor = requireActor(request, CATALOG_READ_ROLES);
    return this.queryBus.execute<ListUnitsQuery, UnitListResult>(
      new ListUnitsQuery(actor.role, query),
    );
  }

  @Post()
  @ApiOperation({ operationId: 'unitsCreate', summary: 'Создать единицу измерения' })
  @ApiCreatedResponse({ type: UnitResponseDto, description: 'Единица создана' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Код уже существует' })
  create(
    @Body() dto: CreateUnitDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: UnitView }> {
    const actor = requireActor(request, ['ADMIN']);
    return this.commandBus
      .execute<CreateUnitCommand, UnitView>(new CreateUnitCommand(actor.role, dto))
      .then((data) => ({ data }));
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'unitsUpdate',
    summary: 'Изменить единицу измерения (код и дробность неизменяемы)',
  })
  @ApiOkResponse({ type: UnitResponseDto, description: 'Единица обновлена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Единица не найдена' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Устаревшая версия' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateUnitDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: UnitView }> {
    const actor = requireActor(request, ['ADMIN']);
    return this.commandBus
      .execute<UpdateUnitCommand, UnitView>(new UpdateUnitCommand(actor.role, id, dto))
      .then((data) => ({ data }));
  }
}

@ApiTags('catalog')
@ApiBearerAuth('bearer')
@Controller('products')
export class ProductsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'productsList', summary: 'Список товаров каталога' })
  @ApiOkResponse({ type: ProductListResponseDto, description: 'Список товаров' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Каталог недоступен роли' })
  list(
    @Query() query: ProductsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ProductListResult> {
    const actor = requireActor(request, CATALOG_READ_ROLES);
    return this.queryBus.execute<ListProductsQuery, ProductListResult>(
      new ListProductsQuery(actor.role, query),
    );
  }

  @Post()
  @ApiOperation({ operationId: 'productsCreate', summary: 'Создать товар' })
  @ApiCreatedResponse({ type: ProductResponseDto, description: 'Товар создан' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ADMIN или PURCHASER',
  })
  create(
    @Body() dto: CreateProductDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ProductView }> {
    const actor = requireActor(request, ['ADMIN', 'PURCHASER']);
    return this.commandBus
      .execute<CreateProductCommand, ProductView>(new CreateProductCommand(actor.role, dto))
      .then((data) => ({ data }));
  }

  @Get(':id')
  @ApiOperation({ operationId: 'productsGet', summary: 'Карточка товара' })
  @ApiOkResponse({ type: ProductResponseDto, description: 'Товар' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Каталог недоступен роли' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Товар не найден' })
  get(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ProductView }> {
    const actor = requireActor(request, CATALOG_READ_ROLES);
    return this.queryBus
      .execute<GetProductQuery, ProductView>(new GetProductQuery(actor.role, id))
      .then((data) => ({ data }));
  }

  @Patch(':id')
  @ApiOperation({ operationId: 'productsUpdate', summary: 'Изменить товар' })
  @ApiOkResponse({ type: ProductResponseDto, description: 'Товар обновлён' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ADMIN или PURCHASER',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Товар не найден' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Устаревшая версия' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ProductView }> {
    const actor = requireActor(request, ['ADMIN', 'PURCHASER']);
    return this.commandBus
      .execute<UpdateProductCommand, ProductView>(new UpdateProductCommand(actor.role, id, dto))
      .then((data) => ({ data }));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'productsDelete', summary: 'Мягко удалить товар' })
  @ApiNoContentResponse({ description: 'Товар удалён' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ADMIN или PURCHASER',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Товар не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или товар используется в заявках',
  })
  async remove(
    @Param('id') id: string,
    @Query() query: DeleteProductQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const actor = requireActor(request, ['ADMIN', 'PURCHASER']);
    await this.commandBus.execute<DeleteProductCommand, undefined>(
      new DeleteProductCommand(actor.role, id, query.version),
    );
  }
}
