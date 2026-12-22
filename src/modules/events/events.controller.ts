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
  CancelEventDto,
  CreateEventDto,
  DeleteEventQueryDto,
  EventListResponseDto,
  EventResponseDto,
  EventVersionDto,
  EventsQueryDto,
  UpdateEventDto,
} from './dto/event.dto.js';
import {
  ActivateEventCommand,
  ArchiveEventCommand,
  CancelEventCommand,
  CompleteEventCommand,
  CreateEventCommand,
  DeleteEventCommand,
  UpdateEventCommand,
} from './events.commands.js';
import { GetEventQuery, ListEventsQuery, type EventListResult } from './events.queries.js';
import type { EventView } from './events.views.js';

@ApiTags('events')
@ApiBearerAuth('bearer')
@Controller('events')
export class EventsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'eventsList', summary: 'Список мероприятий организатора' })
  @ApiOkResponse({ type: EventListResponseDto, description: 'Список мероприятий' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  list(
    @Query() query: EventsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<EventListResult> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.queryBus.execute<ListEventsQuery, EventListResult>(
      new ListEventsQuery(actor.id, actor.role, query),
    );
  }

  @Post()
  @ApiOperation({ operationId: 'eventsCreate', summary: 'Создание мероприятия' })
  @ApiCreatedResponse({ type: EventResponseDto, description: 'Мероприятие создано' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  create(
    @Body() dto: CreateEventDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: EventView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<CreateEventCommand, EventView>(new CreateEventCommand(actor.id, actor.role, dto))
      .then((data) => ({ data }));
  }

  @Get(':id')
  @ApiOperation({ operationId: 'eventsGet', summary: 'Карточка мероприятия' })
  @ApiOkResponse({ type: EventResponseDto, description: 'Мероприятие' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  get(@Param('id') id: string, @Req() request: AuthenticatedRequest): Promise<{ data: EventView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.queryBus
      .execute<GetEventQuery, EventView>(new GetEventQuery(actor.id, actor.role, id))
      .then((data) => ({ data }));
  }

  @Patch(':id')
  @ApiOperation({ operationId: 'eventsUpdate', summary: 'Редактирование мероприятия' })
  @ApiOkResponse({ type: EventResponseDto, description: 'Мероприятие обновлено' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, недопустимое состояние или превышение бюджета',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateEventDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: EventView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<UpdateEventCommand, EventView>(new UpdateEventCommand(actor.id, actor.role, id, dto))
      .then((data) => ({ data }));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'eventsDelete',
    summary: 'Мягкое удаление мероприятия в статусе PLANNING без заявок',
  })
  @ApiNoContentResponse({ description: 'Мероприятие удалено' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  async remove(
    @Param('id') id: string,
    @Query() query: DeleteEventQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const actor = requireActor(request, ['ORGANIZER']);
    await this.commandBus.execute<DeleteEventCommand, undefined>(
      new DeleteEventCommand(actor.id, actor.role, id, query.version),
    );
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'eventsActivate', summary: 'Активировать мероприятие' })
  @ApiOkResponse({ type: EventResponseDto, description: 'Мероприятие активно' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  activate(
    @Param('id') id: string,
    @Body() dto: EventVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: EventView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<ActivateEventCommand, EventView>(
        new ActivateEventCommand(actor.id, actor.role, id, dto.version),
      )
      .then((data) => ({ data }));
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'eventsComplete', summary: 'Завершить мероприятие' })
  @ApiOkResponse({ type: EventResponseDto, description: 'Мероприятие завершено' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, недопустимое состояние или открытые заявки',
  })
  complete(
    @Param('id') id: string,
    @Body() dto: EventVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: EventView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<CompleteEventCommand, EventView>(
        new CompleteEventCommand(actor.id, actor.role, id, dto.version),
      )
      .then((data) => ({ data }));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'eventsCancel', summary: 'Отменить мероприятие' })
  @ApiOkResponse({ type: EventResponseDto, description: 'Мероприятие отменено' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия, недопустимое состояние или есть заказы',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelEventDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: EventView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<CancelEventCommand, EventView>(new CancelEventCommand(actor.id, actor.role, id, dto))
      .then((data) => ({ data }));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'eventsArchive', summary: 'Архивировать мероприятие' })
  @ApiOkResponse({ type: EventResponseDto, description: 'Мероприятие в архиве' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ORGANIZER' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Мероприятие не найдено' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Устаревшая версия или недопустимое состояние',
  })
  archive(
    @Param('id') id: string,
    @Body() dto: EventVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: EventView }> {
    const actor = requireActor(request, ['ORGANIZER']);
    return this.commandBus
      .execute<ArchiveEventCommand, EventView>(
        new ArchiveEventCommand(actor.id, actor.role, id, dto.version),
      )
      .then((data) => ({ data }));
  }
}
