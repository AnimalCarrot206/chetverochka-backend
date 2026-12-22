import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { ApiError } from '../../common/errors/api-error.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  ChangePasswordDto,
  PasswordChangedResponseDto,
  UpdateProfileDto,
  UserResponseDto,
} from './dto/user.dto.js';
import { UsersService, type UserView } from './users.service.js';

function requireUser(request: AuthenticatedRequest): { id: string; sid: string } {
  if (request.user === undefined) {
    throw new ApiError(401, 'UNAUTHENTICATED');
  }
  return { id: request.user.id, sid: request.user.sid };
}

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

@ApiTags('users')
@ApiBearerAuth('bearer')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({ operationId: 'usersMeGet', summary: 'Текущий профиль пользователя' })
  @ApiOkResponse({ type: UserResponseDto, description: 'Профиль пользователя' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  async getMe(@Req() request: AuthenticatedRequest): Promise<{ data: UserView }> {
    const { id } = requireUser(request);
    return { data: await this.users.getMe(id) };
  }

  @Patch('me')
  @ApiOperation({ operationId: 'usersMeUpdate', summary: 'Изменение профиля пользователя' })
  @ApiOkResponse({ type: UserResponseDto, description: 'Обновлённый профиль пользователя' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Устаревшая версия профиля' })
  async updateMe(
    @Body() dto: UpdateProfileDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: UserView }> {
    const { id } = requireUser(request);
    return { data: await this.users.updateProfile(id, dto, requestTraceId(request)) };
  }

  @Post('me/password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'usersMePasswordChange', summary: 'Смена пароля пользователя' })
  @ApiOkResponse({
    type: PasswordChangedResponseDto,
    description: 'Пароль изменён, прочие сессии отозваны',
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: { ok: true } }> {
    const { id, sid } = requireUser(request);
    await this.users.changePassword(id, sid, dto, requestTraceId(request));
    return { data: { ok: true } };
  }
}
