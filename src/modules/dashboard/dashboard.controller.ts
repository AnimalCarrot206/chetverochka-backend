import { Controller, Get, Query, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { ApiError } from '../../common/errors/api-error.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { DashboardService, type DashboardView } from './dashboard.service.js';
import { DashboardQueryDto, DashboardResponseDto } from './dto/dashboard.dto.js';

@ApiTags('dashboard')
@ApiBearerAuth('bearer')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @ApiOperation({ operationId: 'dashboardGet', summary: 'Сводка пользователя по роли' })
  @ApiOkResponse({ type: DashboardResponseDto, description: 'Данные сводки' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  async get(
    @Query() query: DashboardQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: DashboardView }> {
    if (request.user === undefined) {
      throw new ApiError(401, 'UNAUTHENTICATED');
    }
    return {
      data: await this.dashboard.getDashboard(request.user.id, request.user.role, query),
    };
  }
}
