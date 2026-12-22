import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { AdminAuditService, type AuditView } from './admin-audit.service.js';
import { AdminGuard } from './admin.guard.js';
import { AuditListResponseDto } from './dto/admin-response.dto.js';
import { AdminAuditQueryDto } from './dto/admin.dto.js';

@ApiTags('admin')
@ApiBearerAuth('bearer')
@UseGuards(AdminGuard)
@Controller('admin/audit')
export class AdminAuditController {
  constructor(private readonly audit: AdminAuditService) {}

  @Get()
  @ApiOperation({ operationId: 'adminAuditList', summary: 'Журнал аудита' })
  @ApiOkResponse({ type: AuditListResponseDto, description: 'Записи аудита' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  async list(@Query() query: AdminAuditQueryDto): Promise<{
    data: AuditView[];
    meta: { page: number; pageSize: number; total: number; totalPages: number };
  }> {
    return this.audit.list(query);
  }
}
