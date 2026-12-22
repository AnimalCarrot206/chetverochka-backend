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
  Res,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import type { Response } from 'express';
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
} from '@nestjs/swagger';
import { requireActor } from '../../common/access.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  CreateOrdersDto,
  CreateOrdersResponseDto,
  OrderListResponseDto,
  OrderResponseDto,
  OrdersQueryDto,
} from './dto/order.dto.js';
import { CreateOrdersCommand, type CreateOrdersResult } from './orders.commands.js';
import {
  GetOrderQuery,
  ListOrdersQuery,
  type OrderListResult,
  type OrderProjection,
} from './orders.queries.js';
import type { OrderView } from './orders.views.js';

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

@ApiTags('orders')
@ApiBearerAuth('bearer')
@Controller()
export class OrdersController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post('requests/:rid/orders')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'requestsOrdersCreate',
    summary: 'Создать заказы по утверждённой смете (по одному на поставщика)',
  })
  @ApiCreatedResponse({ type: CreateOrdersResponseDto, description: 'Заказы созданы' })
  @ApiOkResponse({
    type: CreateOrdersResponseDto,
    description: 'Заказы уже созданы ранее — возвращаются без дублей',
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  async create(
    @Param('rid') rid: string,
    @Body() dto: CreateOrdersDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: { orders: OrderView[]; requestVersion: number } }> {
    const actor = requireActor(request, ['PURCHASER']);
    const result = await this.commandBus.execute<CreateOrdersCommand, CreateOrdersResult>(
      new CreateOrdersCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
    );
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return { data: { orders: result.orders, requestVersion: result.requestVersion } };
  }

  @Get('orders')
  @ApiOperation({ operationId: 'ordersList', summary: 'Список доступных заказов' })
  @ApiOkResponse({ type: OrderListResponseDto, description: 'Список заказов' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ORGANIZER, PURCHASER, SUPPLIER и COURIER',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Профиль поставщика не найден' })
  list(
    @Query() query: OrdersQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderListResult> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER']);
    return this.queryBus.execute<ListOrdersQuery, OrderListResult>(
      new ListOrdersQuery(actor.id, actor.role, query),
    );
  }

  @Get('orders/:oid')
  @ApiOperation({ operationId: 'ordersGet', summary: 'Карточка заказа по роли пользователя' })
  @ApiOkResponse({ type: OrderResponseDto, description: 'Заказ (курьеру — без цен)' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ORGANIZER, PURCHASER, SUPPLIER и COURIER',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заказ не найден' })
  async get(
    @Param('oid') oid: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: OrderProjection }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER']);
    const data = await this.queryBus.execute<GetOrderQuery, OrderProjection>(
      new GetOrderQuery(actor.id, actor.role, oid),
    );
    return { data };
  }
}
