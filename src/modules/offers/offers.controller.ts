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
  CreateInvitationsDto,
  CreateInvitationsResponseDto,
  DeclineInvitationDto,
  InvitationListResponseDto,
  InvitationResponseDto,
  InvitationsQueryDto,
  RequestInvitationsQueryDto,
  RespondInvitationDto,
} from './dto/invitation.dto.js';
import {
  ComparisonResponseDto,
  EstimateDto,
  EstimateResponseDto,
  RevisionListQueryDto,
  RevisionListResponseDto,
  RevisionResponseDto,
  ReviewDto,
  ReviewResponseDto,
} from './dto/estimate.dto.js';
import {
  CreateInvitationsCommand,
  DeclineInvitationCommand,
  RespondInvitationCommand,
  type CreateInvitationsResult,
} from './offers.commands.js';
import {
  GetSupplierInvitationQuery,
  ListRequestInvitationsQuery,
  ListSupplierInvitationsQuery,
  type InvitationListResult,
} from './offers.queries.js';
import type { ComparisonView, EstimateResult, RevisionView } from './offers.estimate.js';
import { SubmitReviewCommand, type SubmitReviewResult } from './offers.review.commands.js';
import {
  CalculateEstimateQuery,
  GetComparisonQuery,
  GetRevisionQuery,
  ListRevisionsQuery,
  type RevisionListResult,
} from './offers.review.queries.js';
import type { InvitationView } from './offers.views.js';

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

@ApiTags('offers')
@ApiBearerAuth('bearer')
@Controller()
export class OffersController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post('requests/:rid/invitations')
  @ApiOperation({
    operationId: 'requestsInvitationsCreate',
    summary: 'Пригласить активных поставщиков к заявке',
  })
  @ApiCreatedResponse({ type: CreateInvitationsResponseDto, description: 'Приглашения созданы' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации или срока' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT, INVALID_STATE или поставщик уже приглашён',
  })
  create(
    @Param('rid') rid: string,
    @Body() dto: CreateInvitationsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: CreateInvitationsResult }> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.commandBus
      .execute<CreateInvitationsCommand, CreateInvitationsResult>(
        new CreateInvitationsCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Get('requests/:rid/invitations')
  @ApiOperation({
    operationId: 'requestsInvitationsList',
    summary: 'Приглашения заявки для закупщика по раундам',
  })
  @ApiOkResponse({ type: InvitationListResponseDto, description: 'Список приглашений' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  listForRequest(
    @Param('rid') rid: string,
    @Query() query: RequestInvitationsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<InvitationListResult> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.queryBus.execute<ListRequestInvitationsQuery, InvitationListResult>(
      new ListRequestInvitationsQuery(actor.id, actor.role, rid, query),
    );
  }

  @Get('invitations')
  @ApiOperation({
    operationId: 'invitationsList',
    summary: 'Свои приглашения поставщика',
  })
  @ApiOkResponse({ type: InvitationListResponseDto, description: 'Список приглашений' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Профиль поставщика не найден' })
  listOwn(
    @Query() query: InvitationsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<InvitationListResult> {
    const actor = requireActor(request, ['SUPPLIER']);
    return this.queryBus.execute<ListSupplierInvitationsQuery, InvitationListResult>(
      new ListSupplierInvitationsQuery(actor.id, actor.role, query),
    );
  }

  @Get('invitations/:id')
  @ApiOperation({
    operationId: 'invitationsGet',
    summary: 'Своё приглашение поставщика с позициями заявки',
  })
  @ApiOkResponse({ type: InvitationResponseDto, description: 'Приглашение' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Приглашение не найдено' })
  getOwn(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: InvitationView }> {
    const actor = requireActor(request, ['SUPPLIER']);
    return this.queryBus
      .execute<GetSupplierInvitationQuery, InvitationView>(
        new GetSupplierInvitationQuery(actor.id, actor.role, id),
      )
      .then((data) => ({ data }));
  }

  @Post('invitations/:id/respond')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'invitationsRespond',
    summary: 'Подать окончательный ответ на приглашение',
  })
  @ApiOkResponse({ type: InvitationResponseDto, description: 'Приглашение ANSWERED' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации цен и срока' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Приглашение не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT, INVALID_STATE или приглашение уже закрыто',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'INVITE_EXPIRED — срок ответа истёк',
  })
  respond(
    @Param('id') id: string,
    @Body() dto: RespondInvitationDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: InvitationView }> {
    const actor = requireActor(request, ['SUPPLIER']);
    return this.commandBus
      .execute<RespondInvitationCommand, InvitationView>(
        new RespondInvitationCommand(actor.id, actor.role, requestTraceId(request), id, dto),
      )
      .then((data) => ({ data }));
  }

  @Post('invitations/:id/decline')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'invitationsDecline', summary: 'Отказаться от участия' })
  @ApiOkResponse({ type: InvitationResponseDto, description: 'Приглашение DECLINED' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для SUPPLIER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Приглашение не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT, INVALID_STATE или приглашение уже закрыто',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'INVITE_EXPIRED — срок ответа истёк',
  })
  decline(
    @Param('id') id: string,
    @Body() dto: DeclineInvitationDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: InvitationView }> {
    const actor = requireActor(request, ['SUPPLIER']);
    return this.commandBus
      .execute<DeclineInvitationCommand, InvitationView>(
        new DeclineInvitationCommand(actor.id, actor.role, requestTraceId(request), id, dto),
      )
      .then((data) => ({ data }));
  }

  @Get('requests/:rid/comparison')
  @ApiOperation({
    operationId: 'requestsComparisonGet',
    summary: 'Матрица сравнения предложений текущего раунда',
  })
  @ApiOkResponse({ type: ComparisonResponseDto, description: 'Сравнение предложений' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ORGANIZER и PURCHASER',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  comparison(
    @Param('rid') rid: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: ComparisonView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus
      .execute<GetComparisonQuery, ComparisonView>(
        new GetComparisonQuery(actor.id, actor.role, rid),
      )
      .then((data) => ({ data }));
  }

  @Post('requests/:rid/estimate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'requestsEstimate',
    summary: 'Рассчитать смету по выбранным предложениям без записи в БД',
  })
  @ApiOkResponse({ type: EstimateResponseDto, description: 'Расчёт сметы' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  estimate(
    @Param('rid') rid: string,
    @Body() dto: EstimateDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: EstimateResult }> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.queryBus
      .execute<CalculateEstimateQuery, EstimateResult>(
        new CalculateEstimateQuery(actor.id, actor.role, rid, dto.offerIds),
      )
      .then((data) => ({ data }));
  }

  @Post('requests/:rid/review')
  @ApiOperation({
    operationId: 'requestsReviewSubmit',
    summary: 'Отправить смету на согласование и создать версию',
  })
  @ApiCreatedResponse({ type: ReviewResponseDto, description: 'Версия сметы создана' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VERSION_CONFLICT или INVALID_STATE',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'INCOMPLETE_OFFERS — выбраны не все позиции',
  })
  review(
    @Param('rid') rid: string,
    @Body() dto: ReviewDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: SubmitReviewResult }> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.commandBus
      .execute<SubmitReviewCommand, SubmitReviewResult>(
        new SubmitReviewCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Get('requests/:rid/revisions')
  @ApiOperation({
    operationId: 'requestsRevisionsList',
    summary: 'История версий смет заявки',
  })
  @ApiOkResponse({ type: RevisionListResponseDto, description: 'Список версий смет' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ORGANIZER и PURCHASER',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  revisions(
    @Param('rid') rid: string,
    @Query() query: RevisionListQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<RevisionListResult> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus.execute<ListRevisionsQuery, RevisionListResult>(
      new ListRevisionsQuery(actor.id, actor.role, rid, query),
    );
  }

  @Get('requests/:rid/revisions/:id')
  @ApiOperation({
    operationId: 'requestsRevisionsGet',
    summary: 'Конкретная версия сметы заявки',
  })
  @ApiOkResponse({ type: RevisionResponseDto, description: 'Версия сметы' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ORGANIZER и PURCHASER',
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка или версия не найдена' })
  revision(
    @Param('rid') rid: string,
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RevisionView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus
      .execute<GetRevisionQuery, RevisionView>(new GetRevisionQuery(actor.id, actor.role, rid, id))
      .then((data) => ({ data }));
  }
}
