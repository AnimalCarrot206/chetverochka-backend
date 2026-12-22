import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { AdminAdminsService } from './admin-admins.service.js';
import { adminTraceId, requireAdminActor } from './admin-request.js';
import type { AdminUserView } from './admin-user-view.js';
import { AdminGuard } from './admin.guard.js';
import { AdminUserResponseDto } from './dto/admin-response.dto.js';
import { InviteAdminDto } from './dto/admin.dto.js';

@ApiTags('admin')
@ApiBearerAuth('bearer')
@UseGuards(AdminGuard)
@Controller('admin/admins')
export class AdminAdminsController {
  constructor(private readonly admins: AdminAdminsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    operationId: 'adminAdminsInvite',
    summary: 'Пригласить администратора',
  })
  @ApiCreatedResponse({ type: AdminUserResponseDto, description: 'Приглашение отправлено' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Email уже используется' })
  async invite(
    @Body() dto: InviteAdminDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: AdminUserView }> {
    const actorId = requireAdminActor(request);
    return {
      data: await this.admins.invite(dto, actorId, adminTraceId(request)),
    };
  }
}
