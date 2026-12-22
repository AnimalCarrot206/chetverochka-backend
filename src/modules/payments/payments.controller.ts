import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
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
import { PayOrderDto, PayOrderResponseDto } from './dto/payment.dto.js';
import { PayOrderCommand, type PayOrderResult } from './payments.commands.js';

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

function idempotencyKey(header: string | string[] | undefined): string | undefined {
  if (typeof header === 'string') {
    return header;
  }
  return Array.isArray(header) ? header[0] : undefined;
}

@ApiTags('payments')
@ApiBearerAuth('bearer')
@Controller('orders')
export class PaymentsController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post(':oid/pay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'ordersPay',
    summary: 'Учебная оплата заказа (только version и Idempotency-Key)',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Случайный UUID запроса оплаты',
  })
  @ApiOkResponse({ type: PayOrderResponseDto, description: 'Платёж создан или возвращён повторно' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Ошибка валидации или лишние поля',
  })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заказ не найден или чужой' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'PAYMENT_EXISTS, VERSION_CONFLICT или INVALID_STATE',
  })
  async pay(
    @Param('oid') oid: string,
    @Body() dto: PayOrderDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: PayOrderResult }> {
    const actor = requireActor(request, ['ORGANIZER']);
    const data = await this.commandBus.execute<PayOrderCommand, PayOrderResult>(
      new PayOrderCommand(
        actor.id,
        actor.role,
        requestTraceId(request),
        oid,
        idempotencyKey(request.headers['idempotency-key']),
        dto,
      ),
    );
    return { data };
  }
}
