import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { requireActor } from '../../common/access.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  AcceptParcelCommand,
  ClaimOrderCommand,
  CreateIssueCommand,
  DeliverParcelCommand,
  PackOrderCommand,
  PickupParcelCommand,
  ReadyOrderCommand,
  ReleaseOrderCommand,
  ResolveIssueCommand,
  type ReadyOrderResult,
} from './deliveries.commands.js';
import {
  FreeOrdersQuery,
  GetDeliveryRouteQuery,
  GetOrderParcelsQuery,
  GetParcelQuery,
  type DeliveryRouteResult,
  type FreeOrdersResult,
} from './deliveries.queries.js';
import type { CourierOrderView, OrderView } from '../orders/orders.views.js';
import { OrderResponseDto } from '../orders/dto/order.dto.js';
import type { ParcelView } from './deliveries.views.js';
import {
  CreateIssueDto,
  DeliveryRouteResponseDto,
  FreeOrdersQueryDto,
  FreeOrdersResponseDto,
  OrderWithParcelsResponseDto,
  PackOrderDto,
  ParcelListResponseDto,
  ParcelResponseDto,
  ReadyOrderDto,
  ReleaseOrderResponseDto,
  ResolveIssueDto,
  VersionDto,
} from './dto/delivery.dto.js';

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

@ApiTags('deliveries')
@ApiBearerAuth('bearer')
@Controller()
export class DeliveriesController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('orders/free')
  @ApiOperation({
    operationId: 'ordersFreeList',
    summary: 'Очередь свободных готовых заказов (только курьер, без цен)',
  })
  @ApiOkResponse({ type: FreeOrdersResponseDto, description: 'Свободные заказы' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для COURIER' })
  freeOrders(
    @Query() query: FreeOrdersQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<FreeOrdersResult> {
    const actor = requireActor(request, ['COURIER']);
    return this.queryBus.execute<FreeOrdersQuery, FreeOrdersResult>(
      new FreeOrdersQuery(actor.id, actor.role, query),
    );
  }

  @Post('orders/:oid/pack')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'ordersPack', summary: 'Начать сборку заказа (PAID → PACKING)' })
  @ApiOkResponse({ type: OrderResponseDto, description: 'Заказ в сборке' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заказ не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async pack(
    @Param('oid') oid: string,
    @Body() dto: PackOrderDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: OrderView }> {
    const actor = requireActor(request, ['SUPPLIER']);
    const data = await this.commandBus.execute<PackOrderCommand, OrderView>(
      new PackOrderCommand(actor.id, actor.role, requestTraceId(request), oid, dto),
    );
    return { data };
  }

  @Post('orders/:oid/ready')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'ordersReady',
    summary: 'Завершить сборку: создать посылки и перевести заказ в READY',
  })
  @ApiOkResponse({ type: OrderWithParcelsResponseDto, description: 'Заказ готов к доставке' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'ALLOCATION_MISMATCH: разбивка не совпадает с заказом',
  })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заказ не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async ready(
    @Param('oid') oid: string,
    @Body() dto: ReadyOrderDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: OrderView & { parcels: ParcelView[] } }> {
    const actor = requireActor(request, ['SUPPLIER']);
    const result = await this.commandBus.execute<ReadyOrderCommand, ReadyOrderResult>(
      new ReadyOrderCommand(actor.id, actor.role, requestTraceId(request), oid, dto),
    );
    return { data: { ...result.order, parcels: result.parcels } };
  }

  @Post('orders/:oid/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'ordersClaim', summary: 'Атомарно взять свободный заказ курьеру' })
  @ApiOkResponse({ type: OrderResponseDto, description: 'Заказ назначен курьеру' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для COURIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заказ не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'ALREADY_CLAIMED, INVALID_STATE или VERSION_CONFLICT',
  })
  async claim(
    @Param('oid') oid: string,
    @Body() dto: VersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: CourierOrderView }> {
    const actor = requireActor(request, ['COURIER']);
    const data = await this.commandBus.execute<ClaimOrderCommand, CourierOrderView>(
      new ClaimOrderCommand(actor.id, actor.role, requestTraceId(request), oid, dto),
    );
    return { data };
  }

  @Post('orders/:oid/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'ordersRelease',
    summary: 'Вернуть заказ в очередь (только до первого забора)',
  })
  @ApiOkResponse({ type: ReleaseOrderResponseDto, description: 'Назначение снято' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для COURIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заказ не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async release(
    @Param('oid') oid: string,
    @Body() dto: VersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: { ok: true } }> {
    const actor = requireActor(request, ['COURIER']);
    const data = await this.commandBus.execute<ReleaseOrderCommand, { ok: true }>(
      new ReleaseOrderCommand(actor.id, actor.role, requestTraceId(request), oid, dto),
    );
    return { data };
  }

  @Get('deliveries/route')
  @ApiOperation({ operationId: 'deliveriesRoute', summary: 'Маршрутный лист курьера' })
  @ApiOkResponse({ type: DeliveryRouteResponseDto, description: 'Упорядоченные точки маршрута' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для COURIER' })
  route(@Req() request: AuthenticatedRequest): Promise<{ data: DeliveryRouteResult }> {
    const actor = requireActor(request, ['COURIER']);
    return this.queryBus
      .execute<GetDeliveryRouteQuery, DeliveryRouteResult>(
        new GetDeliveryRouteQuery(actor.id, actor.role),
      )
      .then((data) => ({ data }));
  }

  @Get('orders/:oid/parcels')
  @ApiOperation({ operationId: 'ordersParcelsList', summary: 'Посылки заказа' })
  @ApiOkResponse({ type: ParcelListResponseDto, description: 'Посылки заказа' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Роль не имеет доступа' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заказ не найден' })
  async orderParcels(
    @Param('oid') oid: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ParcelView[] }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER']);
    const data = await this.queryBus.execute<GetOrderParcelsQuery, ParcelView[]>(
      new GetOrderParcelsQuery(actor.id, actor.role, oid),
    );
    return { data };
  }

  @Get('parcels/:id')
  @ApiOperation({ operationId: 'parcelsGet', summary: 'Карточка посылки' })
  @ApiOkResponse({ type: ParcelResponseDto, description: 'Посылка' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Роль не имеет доступа' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Посылка не найдена' })
  async parcel(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ParcelView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER']);
    const data = await this.queryBus.execute<GetParcelQuery, ParcelView>(
      new GetParcelQuery(actor.id, actor.role, id),
    );
    return { data };
  }

  @Post('parcels/:id/pickup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'parcelsPickup',
    summary: 'Отметить забор посылки (PREPARED → PICKED_UP)',
  })
  @ApiOkResponse({ type: ParcelResponseDto, description: 'Посылка забрана' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для COURIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Посылка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async pickup(
    @Param('id') id: string,
    @Body() dto: VersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ParcelView }> {
    const actor = requireActor(request, ['COURIER']);
    const data = await this.commandBus.execute<PickupParcelCommand, ParcelView>(
      new PickupParcelCommand(actor.id, actor.role, requestTraceId(request), id, dto),
    );
    return { data };
  }

  @Post('parcels/:id/deliver')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'parcelsDeliver',
    summary: 'Отметить доставку посылки курьером (PICKED_UP → DELIVERED)',
  })
  @ApiOkResponse({ type: ParcelResponseDto, description: 'Посылка доставлена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для COURIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Посылка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async deliver(
    @Param('id') id: string,
    @Body() dto: VersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ParcelView }> {
    const actor = requireActor(request, ['COURIER']);
    const data = await this.commandBus.execute<DeliverParcelCommand, ParcelView>(
      new DeliverParcelCommand(actor.id, actor.role, requestTraceId(request), id, dto),
    );
    return { data };
  }

  @Post('parcels/:id/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'parcelsAccept',
    summary: 'Принять доставленную посылку (DELIVERED → ACCEPTED)',
  })
  @ApiOkResponse({ type: ParcelResponseDto, description: 'Посылка принята' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Посылка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async accept(
    @Param('id') id: string,
    @Body() dto: VersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ParcelView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    const data = await this.commandBus.execute<AcceptParcelCommand, ParcelView>(
      new AcceptParcelCommand(actor.id, actor.role, requestTraceId(request), id, dto),
    );
    return { data };
  }

  @Post('parcels/:id/issues')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    operationId: 'parcelsCreateIssue',
    summary: 'Зарегистрировать проблему по доставленной посылке (DELIVERED → ISSUE)',
  })
  @ApiCreatedResponse({ type: ParcelResponseDto, description: 'Проблема зарегистрирована' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Посылка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT, INVALID_STATE или открытая проблема уже есть',
  })
  async createIssue(
    @Param('id') id: string,
    @Body() dto: CreateIssueDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ParcelView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    const data = await this.commandBus.execute<CreateIssueCommand, ParcelView>(
      new CreateIssueCommand(actor.id, actor.role, requestTraceId(request), id, dto),
    );
    return { data };
  }

  @Post('issues/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'issuesResolve',
    summary: 'Зафиксировать внешнее урегулирование проблемы (ISSUE → DELIVERED)',
  })
  @ApiOkResponse({ type: ParcelResponseDto, description: 'Проблема урегулирована' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Проблема не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async resolveIssue(
    @Param('id') id: string,
    @Body() dto: ResolveIssueDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ParcelView }> {
    const actor = requireActor(request, ['PURCHASER']);
    const data = await this.commandBus.execute<ResolveIssueCommand, ParcelView>(
      new ResolveIssueCommand(actor.id, actor.role, requestTraceId(request), id, dto),
    );
    return { data };
  }
}
