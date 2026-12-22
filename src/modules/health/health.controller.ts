import { Controller, Get } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiError } from '../../common/errors/api-error.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { HealthResponseDto } from './dto/health.dto.js';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get('live')
  @ApiOperation({ operationId: 'healthLive', summary: 'Проверка живости процесса' })
  @ApiOkResponse({ type: HealthResponseDto, description: 'Процесс запущен' })
  live(): { data: { status: 'ok' } } {
    return { data: { status: 'ok' } };
  }

  @Get('ready')
  @ApiOperation({ operationId: 'healthReady', summary: 'Проверка готовности к работе' })
  @ApiOkResponse({ type: HealthResponseDto, description: 'База данных и хранилище доступны' })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description: 'База данных или хранилище недоступны',
  })
  async ready(): Promise<{ data: { status: 'ok' } }> {
    const [database, storage] = await Promise.all([
      this.prisma.isHealthy(),
      this.storage.isWritable(),
    ]);
    if (!database || !storage) {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', undefined, {
        details: {
          checks: {
            database: database ? 'up' : 'down',
            storage: storage ? 'up' : 'down',
          },
        },
      });
    }
    return { data: { status: 'ok' } };
  }
}
