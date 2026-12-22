import { Body, Controller, Get, Patch, Query, Req } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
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
  SupplierListResponseDto,
  SupplierResponseDto,
  SuppliersQueryDto,
  UpdateSupplierMeDto,
} from './dto/supplier.dto.js';
import { UpdateSupplierMeCommand, type SupplierView } from './suppliers.commands.js';
import {
  GetSupplierMeQuery,
  ListSuppliersQuery,
  type SupplierListResult,
} from './suppliers.queries.js';

@ApiTags('suppliers')
@ApiBearerAuth('bearer')
@Controller('suppliers')
export class SuppliersController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'suppliersList',
    summary: 'Список активных поставщиков для закупщика',
  })
  @ApiOkResponse({ type: SupplierListResponseDto, description: 'Список поставщиков' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  list(
    @Query() query: SuppliersQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<SupplierListResult> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.queryBus.execute<ListSuppliersQuery, SupplierListResult>(
      new ListSuppliersQuery(actor.role, query),
    );
  }

  @Get('me')
  @ApiOperation({ operationId: 'suppliersMeGet', summary: 'Профиль текущего поставщика' })
  @ApiOkResponse({ type: SupplierResponseDto, description: 'Профиль поставщика' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Профиль поставщика не найден' })
  getMe(@Req() request: AuthenticatedRequest): Promise<{ data: SupplierView }> {
    const actor = requireActor(request, ['SUPPLIER']);
    return this.queryBus
      .execute<GetSupplierMeQuery, SupplierView>(new GetSupplierMeQuery(actor.id, actor.role))
      .then((data) => ({ data }));
  }

  @Patch('me')
  @ApiOperation({ operationId: 'suppliersMeUpdate', summary: 'Изменить профиль поставщика' })
  @ApiOkResponse({ type: SupplierResponseDto, description: 'Профиль поставщика обновлён' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Профиль поставщика не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или адрес забора заблокирован после первого заказа',
  })
  updateMe(
    @Body() dto: UpdateSupplierMeDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: SupplierView }> {
    const actor = requireActor(request, ['SUPPLIER']);
    return this.commandBus
      .execute<UpdateSupplierMeCommand, SupplierView>(
        new UpdateSupplierMeCommand(actor.id, actor.role, dto),
      )
      .then((data) => ({ data }));
  }
}
