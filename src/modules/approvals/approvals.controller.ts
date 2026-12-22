import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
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
import { requireActor } from '../../common/access.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { RequestResponseDto } from '../requests/dto/request.dto.js';
import type { RequestCardView } from '../requests/requests.views.js';
import {
  ApproveRequestCommand,
  RejectRequestCommand,
  ReopenRequestCommand,
} from './approvals.commands.js';
import { ApproveRequestDto, RejectRequestDto, ReopenRequestDto } from './dto/approval.dto.js';

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

@ApiTags('approvals')
@ApiBearerAuth('bearer')
@Controller('requests')
export class ApprovalsController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post(':rid/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'requestsApprove',
    summary: 'Утвердить версию сметы и зарезервировать бюджет',
  })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка APPROVED' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'BUDGET_EXCEEDED, VERSION_CONFLICT или INVALID_STATE',
  })
  approve(
    @Param('rid') rid: string,
    @Body() dto: ApproveRequestDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<ApproveRequestCommand, RequestCardView>(
        new ApproveRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Post(':rid/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'requestsReject', summary: 'Отклонить смету с причиной' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка REWORK' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Не указана причина' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  reject(
    @Param('rid') rid: string,
    @Body() dto: RejectRequestDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<RejectRequestCommand, RequestCardView>(
        new RejectRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Post(':rid/reopen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'requestsReopen',
    summary: 'Вернуть утверждённую смету на доработку и снять резерв',
  })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка REWORK, резерв снят' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Не указана причина' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT, INVALID_STATE или уже есть заказы',
  })
  reopen(
    @Param('rid') rid: string,
    @Body() dto: ReopenRequestDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<ReopenRequestCommand, RequestCardView>(
        new ReopenRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }
}
