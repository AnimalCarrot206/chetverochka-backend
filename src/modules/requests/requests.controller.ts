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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { requireActor } from '../../common/access.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  CommentListResponseDto,
  CommentResponseDto,
  CreateCommentDto,
  CreateItemDto,
  CreateRequestDto,
  DeleteItemQueryDto,
  DeleteRequestQueryDto,
  FreeRequestsQueryDto,
  HistoryListResponseDto,
  ImportRequestBodyDto,
  PageQueryDto,
  QueueRequestListResponseDto,
  RequestReasonDto,
  RequestResponseDto,
  RequestVersionDto,
  RequestsQueryDto,
  RequestListResponseDto,
  UpdateItemDto,
  UpdateRequestDto,
} from './dto/request.dto.js';
import {
  AddItemCommand,
  ArchiveRequestCommand,
  CancelRequestCommand,
  ClaimRequestCommand,
  CreateCommentCommand,
  CreateRequestCommand,
  DeleteItemCommand,
  DeleteRequestCommand,
  ImportItemsCommand,
  NextRoundCommand,
  SubmitRequestCommand,
  UpdateItemCommand,
  UpdateRequestCommand,
  type CommentView,
} from './requests.commands.js';
import { CSV_MAX_BYTES, type UploadedCsvFile } from './requests.csv.js';
import {
  GetRequestQuery,
  ListCommentsQuery,
  ListFreeRequestsQuery,
  ListHistoryQuery,
  ListRequestsQuery,
  type CommentView as QueryCommentView,
  type HistoryEntryView,
  type PageResult,
  type QueueRequestListResult,
  type RequestListResult,
} from './requests.queries.js';
import type { RequestCardView } from './requests.views.js';

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

@ApiTags('requests')
@ApiBearerAuth('bearer')
@Controller('requests')
export class RequestsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'requestsList', summary: 'Список заявок в области доступа' })
  @ApiOkResponse({ type: RequestListResponseDto, description: 'Список заявок' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Доступ только для ORGANIZER и PURCHASER',
  })
  list(
    @Query() query: RequestsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<RequestListResult> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus.execute<ListRequestsQuery, RequestListResult>(
      new ListRequestsQuery(actor.id, actor.role, query),
    );
  }

  @Get('free')
  @ApiOperation({ operationId: 'requestsFreeList', summary: 'Очередь свободных заявок NEW' })
  @ApiOkResponse({ type: QueueRequestListResponseDto, description: 'Свободные заявки' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  free(
    @Query() query: FreeRequestsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<QueueRequestListResult> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.queryBus.execute<ListFreeRequestsQuery, QueueRequestListResult>(
      new ListFreeRequestsQuery(actor.id, actor.role, query),
    );
  }

  @Post()
  @ApiOperation({ operationId: 'requestsCreate', summary: 'Создать черновик заявки' })
  @ApiCreatedResponse({ type: RequestResponseDto, description: 'Черновик создан' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Недопустимое состояние мероприятия',
  })
  create(
    @Body() dto: CreateRequestDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<CreateRequestCommand, RequestCardView>(
        new CreateRequestCommand(actor.id, actor.role, requestTraceId(request), dto),
      )
      .then((data) => ({ data }));
  }

  @Get(':rid')
  @ApiOperation({ operationId: 'requestsGet', summary: 'Карточка заявки с позициями' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  get(
    @Param('rid') rid: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus
      .execute<GetRequestQuery, RequestCardView>(new GetRequestQuery(actor.id, actor.role, rid))
      .then((data) => ({ data }));
  }

  @Patch(':rid')
  @ApiOperation({ operationId: 'requestsUpdate', summary: 'Редактировать черновик заявки' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка обновлена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  update(
    @Param('rid') rid: string,
    @Body() dto: UpdateRequestDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<UpdateRequestCommand, RequestCardView>(
        new UpdateRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Delete(':rid')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'requestsDelete', summary: 'Мягко удалить черновик без позиций' })
  @ApiNoContentResponse({ description: 'Черновик удалён' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, не черновик или есть зависимости',
  })
  async remove(
    @Param('rid') rid: string,
    @Query() query: DeleteRequestQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const actor = requireActor(request, ['ORGANIZER']);
    await this.commandBus.execute<DeleteRequestCommand, undefined>(
      new DeleteRequestCommand(actor.id, actor.role, requestTraceId(request), rid, query.version),
    );
  }

  @Post(':rid/items')
  @ApiOperation({ operationId: 'requestsAddItem', summary: 'Добавить позицию в заявку' })
  @ApiCreatedResponse({ type: RequestResponseDto, description: 'Позиция добавлена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации или количества' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, недопустимое состояние или дубль позиции',
  })
  addItem(
    @Param('rid') rid: string,
    @Body() dto: CreateItemDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.commandBus
      .execute<AddItemCommand, RequestCardView>(
        new AddItemCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Patch(':rid/items/:id')
  @ApiOperation({ operationId: 'requestsUpdateItem', summary: 'Изменить позицию заявки' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Позиция изменена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации или количества' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка или позиция не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, недопустимое состояние или дубль позиции',
  })
  updateItem(
    @Param('rid') rid: string,
    @Param('id') id: string,
    @Body() dto: UpdateItemDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.commandBus
      .execute<UpdateItemCommand, RequestCardView>(
        new UpdateItemCommand(actor.id, actor.role, requestTraceId(request), rid, id, dto),
      )
      .then((data) => ({ data }));
  }

  @Delete(':rid/items/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'requestsDeleteItem', summary: 'Удалить позицию заявки' })
  @ApiNoContentResponse({ description: 'Позиция удалена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка или позиция не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  async deleteItem(
    @Param('rid') rid: string,
    @Param('id') id: string,
    @Query() query: DeleteItemQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    await this.commandBus.execute<DeleteItemCommand, undefined>(
      new DeleteItemCommand(actor.id, actor.role, requestTraceId(request), rid, id, query.version),
    );
  }

  @Post(':rid/import')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: CSV_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'version'],
      properties: {
        file: { type: 'string', format: 'binary' },
        version: { type: 'integer', minimum: 1 },
        allowDuplicate: { type: 'boolean' },
      },
    },
  })
  @ApiOperation({
    operationId: 'requestsImport',
    summary: 'Импортировать позиции из CSV одной транзакцией',
  })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Позиции импортированы' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка CSV или валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, недопустимое состояние или дубль позиции',
  })
  importItems(
    @Param('rid') rid: string,
    @Body() dto: ImportRequestBodyDto,
    @UploadedFile() file: UploadedCsvFile | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.commandBus
      .execute<ImportItemsCommand, RequestCardView>(
        new ImportItemsCommand(actor.id, actor.role, requestTraceId(request), rid, dto, file),
      )
      .then((data) => ({ data }));
  }

  @Post(':rid/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'requestsSubmit', summary: 'Опубликовать заявку (DRAFT -> NEW)' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка опубликована' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  submit(
    @Param('rid') rid: string,
    @Body() dto: RequestVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<SubmitRequestCommand, RequestCardView>(
        new SubmitRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto.version),
      )
      .then((data) => ({ data }));
  }

  @Post(':rid/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'requestsClaim', summary: 'Взять свободную заявку в работу' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка назначена закупщику' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'ALREADY_CLAIMED, VERSION_CONFLICT или INVALID_STATE',
  })
  claim(
    @Param('rid') rid: string,
    @Body() dto: RequestVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.commandBus
      .execute<ClaimRequestCommand, RequestCardView>(
        new ClaimRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto.version),
      )
      .then((data) => ({ data }));
  }

  @Post(':rid/next-round')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'requestsNextRound', summary: 'Начать новый раунд (REWORK)' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Новый раунд начат' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для PURCHASER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  nextRound(
    @Param('rid') rid: string,
    @Body() dto: RequestReasonDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['PURCHASER']);
    return this.commandBus
      .execute<NextRoundCommand, RequestCardView>(
        new NextRoundCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Post(':rid/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'requestsCancel', summary: 'Отменить заявку с причиной' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка отменена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, недопустимое состояние или есть заказы',
  })
  cancel(
    @Param('rid') rid: string,
    @Body() dto: RequestReasonDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<CancelRequestCommand, RequestCardView>(
        new CancelRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Post(':rid/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'requestsArchive', summary: 'Архивировать заявку' })
  @ApiOkResponse({ type: RequestResponseDto, description: 'Заявка в архиве' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  archive(
    @Param('rid') rid: string,
    @Body() dto: RequestVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: RequestCardView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<ArchiveRequestCommand, RequestCardView>(
        new ArchiveRequestCommand(actor.id, actor.role, requestTraceId(request), rid, dto.version),
      )
      .then((data) => ({ data }));
  }

  @Get(':rid/comments')
  @ApiOperation({ operationId: 'requestsCommentsList', summary: 'Комментарии заявки' })
  @ApiOkResponse({ type: CommentListResponseDto, description: 'Комментарии' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  listComments(
    @Param('rid') rid: string,
    @Query() query: PageQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PageResult<QueryCommentView>> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus.execute<ListCommentsQuery, PageResult<QueryCommentView>>(
      new ListCommentsQuery(actor.id, actor.role, rid, query),
    );
  }

  @Post(':rid/comments')
  @ApiOperation({ operationId: 'requestsCommentsCreate', summary: 'Добавить комментарий' })
  @ApiCreatedResponse({ type: CommentResponseDto, description: 'Комментарий создан' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Архив доступен только для чтения' })
  createComment(
    @Param('rid') rid: string,
    @Body() dto: CreateCommentDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: CommentView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.commandBus
      .execute<CreateCommentCommand, CommentView>(
        new CreateCommentCommand(actor.id, actor.role, requestTraceId(request), rid, dto),
      )
      .then((data) => ({ data }));
  }

  @Get(':rid/history')
  @ApiOperation({ operationId: 'requestsHistoryList', summary: 'История действий по заявке' })
  @ApiOkResponse({ type: HistoryListResponseDto, description: 'История заявки' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка не найдена' })
  history(
    @Param('rid') rid: string,
    @Query() query: PageQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PageResult<HistoryEntryView>> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus.execute<ListHistoryQuery, PageResult<HistoryEntryView>>(
      new ListHistoryQuery(actor.id, actor.role, rid, query),
    );
  }
}
