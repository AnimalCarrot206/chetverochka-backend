import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { ApiError } from '../../common/errors/api-error.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  NotificationListResponseDto,
  NotificationResponseDto,
  NotificationsQueryDto,
  ReadAllNotificationsResponseDto,
} from './dto/notification.dto.js';
import { NotificationsService, type NotificationListResult } from './notifications.service.js';
import type { NotificationView } from './notifications.service.js';

function requireUserId(request: AuthenticatedRequest): string {
  if (request.user === undefined) {
    throw new ApiError(401, 'UNAUTHENTICATED');
  }
  return request.user.id;
}

@ApiTags('notifications')
@ApiBearerAuth('bearer')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ operationId: 'notificationsList', summary: 'Уведомления пользователя' })
  @ApiOkResponse({ type: NotificationListResponseDto, description: 'Список уведомлений' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  async list(
    @Query() query: NotificationsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<NotificationListResult> {
    return this.notifications.list(requireUserId(request), query);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'notificationsReadAll',
    summary: 'Отметить все уведомления прочитанными',
  })
  @ApiOkResponse({
    type: ReadAllNotificationsResponseDto,
    description: 'Все уведомления прочитаны',
  })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  async readAll(@Req() request: AuthenticatedRequest): Promise<{ data: { count: number } }> {
    const count = await this.notifications.markAllRead(requireUserId(request));
    return { data: { count } };
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'notificationsRead', summary: 'Отметить уведомление прочитанным' })
  @ApiOkResponse({ type: NotificationResponseDto, description: 'Уведомление прочитано' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Уведомление не найдено' })
  async read(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: NotificationView }> {
    return { data: await this.notifications.markRead(requireUserId(request), id) };
  }
}
