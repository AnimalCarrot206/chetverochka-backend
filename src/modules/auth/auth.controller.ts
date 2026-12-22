import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ApiError } from '../../common/errors/api-error.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { RateLimitGuard } from '../../common/guards/rate-limit.guard.js';
import { AuthPasswordResetService } from './auth-password-reset.service.js';
import { AuthRegistrationService } from './auth-registration.service.js';
import { AuthSessionService, type AuthResponsePayload } from './auth-session.service.js';
import { CsrfGuard } from './guards/csrf.guard.js';
import {
  parseRefreshCookie,
  serializeClearedRefreshCookie,
  serializeRefreshCookie,
} from './refresh-cookie.js';
import {
  AuthResponseDto,
  OkResponseDto,
  ResendResponseDto,
  RegisterResponseDto,
  VerifyResponseDto,
} from './dto/auth-response.dto.js';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResendDto,
  ResetPasswordDto,
  VerifyDto,
} from './dto/auth.dto.js';

const RESEND_RATE_LIMIT = {
  name: 'auth-resend',
  limit: 3,
  windowMs: 15 * 60 * 1000,
  scope: 'ip-email' as const,
};

const LOGIN_RATE_LIMIT = {
  name: 'auth-login',
  limit: 10,
  windowMs: 60 * 1000,
  scope: 'ip-email' as const,
};

const FORGOT_PASSWORD_RATE_LIMIT = {
  name: 'auth-forgot-password',
  limit: 3,
  windowMs: 15 * 60 * 1000,
  scope: 'ip-email' as const,
};

@ApiTags('auth')
@Controller('auth')
@Public()
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(
    private readonly registration: AuthRegistrationService,
    private readonly passwordReset: AuthPasswordResetService,
    private readonly sessions: AuthSessionService,
    @Inject(APP_ENV)
    private readonly env: Pick<AppEnv, 'cookieSecure' | 'refreshTtlSeconds'>,
  ) {}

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

  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(FORGOT_PASSWORD_RATE_LIMIT)
  @ApiOperation({
    operationId: 'authForgotPassword',
    summary: 'Запрос восстановления пароля',
  })
  @ApiBody({ type: ForgotPasswordDto })
  @ApiAcceptedResponse({ type: ResendResponseDto, description: 'Запрос принят' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Некорректные данные' })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'Превышен лимит запросов',
  })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<{ data: { ok: true } }> {
    await this.passwordReset.forgot(dto.email);
    return { data: { ok: true } };
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'authResetPassword',
    summary: 'Установка нового пароля по ссылке',
  })
  @ApiBody({ type: ResetPasswordDto })
  @ApiOkResponse({ type: OkResponseDto, description: 'Пароль изменён' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Ссылка недействительна или введён некорректный пароль',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Учётная запись не может установить пароль по ссылке',
  })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() request: Request,
  ): Promise<{ data: { ok: true } }> {
    await this.passwordReset.reset(dto.token, dto.newPassword, resolveTraceId(request));
    return { data: { ok: true } };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @RateLimit(LOGIN_RATE_LIMIT)
  @ApiOperation({ operationId: 'authLogin', summary: 'Вход по email и паролю' })
  @ApiBody({ type: LoginDto })
  @ApiOkResponse({ type: AuthResponseDto, description: 'Вход выполнен' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Некорректные данные' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Неверный email или пароль' })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Учётная запись неактивна или заблокирована',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'Превышен лимит попыток входа',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: AuthResponsePayload }> {
    const result = await this.sessions.login(dto, resolveTraceId(request));
    response.setHeader('Set-Cookie', serializeRefreshCookie(result.refreshToken, this.env));
    return { data: result.response };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @ApiOperation({ operationId: 'authRefresh', summary: 'Ротация refresh-сессии' })
  @ApiOkResponse({ type: AuthResponseDto, description: 'Сессия обновлена' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Тело запроса должно быть пустым' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Сессия недействительна' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Запрос отклонён CSRF-проверкой' })
  async refresh(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: AuthResponsePayload }> {
    this.assertEmptyBody(body);
    try {
      const result = await this.sessions.refresh(parseRefreshCookie(request.headers.cookie));
      response.setHeader('Set-Cookie', serializeRefreshCookie(result.refreshToken, this.env));
      return { data: result.response };
    } catch (error: unknown) {
      response.setHeader('Set-Cookie', serializeClearedRefreshCookie(this.env));
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @ApiOperation({ operationId: 'authLogout', summary: 'Выход и отзыв сессии' })
  @ApiOkResponse({ type: OkResponseDto, description: 'Сессия отозвана' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Тело запроса должно быть пустым' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Запрос отклонён CSRF-проверкой' })
  async logout(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: { ok: true } }> {
    this.assertEmptyBody(body);
    await this.sessions.logout(parseRefreshCookie(request.headers.cookie));
    response.setHeader('Set-Cookie', serializeClearedRefreshCookie(this.env));
    return { data: { ok: true } };
  }

  private assertEmptyBody(body: unknown): void {
    if (body === undefined || body === null) {
      return;
    }
    if (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0) {
      return;
    }
    throw new ApiError(400, 'VALIDATION_ERROR', undefined, {
      details: { fields: [{ field: 'body', reason: 'Тело запроса должно быть пустым' }] },
    });
  }
}
