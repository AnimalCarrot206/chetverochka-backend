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
  UseGuards,
} from '@nestjs/common';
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
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { adminTraceId, requireAdminActor } from './admin-request.js';
import type { AdminUserView } from './admin-user-view.js';
import { AdminUsersService } from './admin-users.service.js';
import { AdminGuard } from './admin.guard.js';
import { AdminUserListResponseDto, AdminUserResponseDto } from './dto/admin-response.dto.js';
import { AdminUsersQueryDto, ReasonVersionDto, VersionDto } from './dto/admin.dto.js';

@ApiTags('admin')
@ApiBearerAuth('bearer')
@UseGuards(AdminGuard)
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @ApiOperation({ operationId: 'adminUsersList', summary: 'Список пользователей' })
  @ApiOkResponse({ type: AdminUserListResponseDto, description: 'Список пользователей' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  async list(@Query() query: AdminUsersQueryDto): Promise<{
    data: AdminUserView[];
    meta: { page: number; pageSize: number; total: number; totalPages: number };
  }> {
    return this.users.list(query);
  }

  @Get(':id')
  @ApiOperation({ operationId: 'adminUsersGet', summary: 'Карточка пользователя' })
  @ApiOkResponse({ type: AdminUserResponseDto, description: 'Пользователь' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Пользователь не найден' })
  async getById(@Param('id') id: string): Promise<{ data: AdminUserView }> {
    return { data: await this.users.getById(id) };
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'adminUsersApprove', summary: 'Одобрить регистрацию' })
  @ApiOkResponse({ type: AdminUserResponseDto, description: 'Пользователь активирован' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Пользователь не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Недопустимое состояние или устаревшая версия',
  })
  async approve(
    @Param('id') id: string,
    @Body() dto: VersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: AdminUserView }> {
    const actorId = requireAdminActor(request);
    return {
      data: await this.users.approve(id, dto, actorId, adminTraceId(request)),
    };
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'adminUsersReject', summary: 'Отклонить регистрацию' })
  @ApiOkResponse({ type: AdminUserResponseDto, description: 'Регистрация отклонена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Пользователь не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Недопустимое состояние или устаревшая версия',
  })
  async reject(
    @Param('id') id: string,
    @Body() dto: ReasonVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: AdminUserView }> {
    const actorId = requireAdminActor(request);
    return {
      data: await this.users.reject(id, dto, actorId, adminTraceId(request)),
    };
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'adminUsersBlock', summary: 'Заблокировать пользователя' })
  @ApiOkResponse({ type: AdminUserResponseDto, description: 'Пользователь заблокирован' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Пользователь не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Недопустимое состояние, последний администратор или устаревшая версия',
  })
  async block(
    @Param('id') id: string,
    @Body() dto: ReasonVersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: AdminUserView }> {
    const actorId = requireAdminActor(request);
    return {
      data: await this.users.block(id, dto, actorId, adminTraceId(request)),
    };
  }

  @Post(':id/unblock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'adminUsersUnblock', summary: 'Разблокировать пользователя' })
  @ApiOkResponse({ type: AdminUserResponseDto, description: 'Пользователь разблокирован' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Пользователь не найден' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Недопустимое состояние или устаревшая версия',
  })
  async unblock(
    @Param('id') id: string,
    @Body() dto: VersionDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: AdminUserView }> {
    const actorId = requireAdminActor(request);
    return {
      data: await this.users.unblock(id, dto, actorId, adminTraceId(request)),
    };
  }
}
