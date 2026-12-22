import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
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
import { ListAuditQuery, type AuditListResult } from './admin-audit.queries.js';
import { AdminGuard } from './admin.guard.js';
import { AuditListResponseDto } from './dto/admin-response.dto.js';
import { AdminAuditQueryDto } from './dto/admin.dto.js';

@ApiTags('admin')
@ApiBearerAuth('bearer')
@UseGuards(AdminGuard)
@Controller('admin/audit')
export class AdminAuditController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @ApiOperation({ operationId: 'adminAuditList', summary: 'Журнал аудита' })
  @ApiOkResponse({ type: AuditListResponseDto, description: 'Записи аудита' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ только для ADMIN' })
  list(@Query() query: AdminAuditQueryDto): Promise<AuditListResult> {
    return this.queryBus.execute<ListAuditQuery, AuditListResult>(new ListAuditQuery(query));
  }
}
