import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { RateLimitGuard } from '../../common/guards/rate-limit.guard.js';
import { AuthRegistrationService } from './auth-registration.service.js';
import {
  ResendResponseDto,
  RegisterResponseDto,
  VerifyResponseDto,
} from './dto/auth-response.dto.js';
import { RegisterDto, ResendDto, VerifyDto } from './dto/auth.dto.js';

const RESEND_RATE_LIMIT = {
  name: 'auth-resend',
  limit: 3,
  windowMs: 15 * 60 * 1000,
  scope: 'ip-email' as const,
};

@ApiTags('auth')
@Controller('auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(private readonly registration: AuthRegistrationService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ operationId: 'authRegister', summary: 'Публичная регистрация' })
  @ApiBody({ type: RegisterDto })
  @ApiCreatedResponse({ type: RegisterResponseDto, description: 'Пользователь создан' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Некорректные данные' })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Email уже используется' })
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
  ): Promise<{ data: { id: string; status: 'UNVERIFIED' } }> {
    const result = await this.registration.register(dto, resolveTraceId(request));
    return { data: result };
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'authVerify', summary: 'Подтверждение адреса почты' })
  @ApiBody({ type: VerifyDto })
  @ApiOkResponse({ type: VerifyResponseDto, description: 'Email подтверждён' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Ссылка недействительна или истекла',
  })
  async verify(
    @Body() dto: VerifyDto,
    @Req() request: Request,
  ): Promise<{ data: { status: 'ACTIVE' | 'PENDING' } }> {
    const result = await this.registration.verify(dto.token, resolveTraceId(request));
    return { data: result };
  }

  @Post('resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(RESEND_RATE_LIMIT)
  @ApiOperation({
    operationId: 'authResend',
    summary: 'Повторная отправка письма подтверждения',
  })
  @ApiBody({ type: ResendDto })
  @ApiAcceptedResponse({ type: ResendResponseDto, description: 'Запрос принят' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Некорректные данные' })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'Превышен лимит запросов',
  })
  async resend(@Body() dto: ResendDto): Promise<{ data: { ok: true } }> {
    await this.registration.resend(dto.email);
    return { data: { ok: true } };
  }
}
