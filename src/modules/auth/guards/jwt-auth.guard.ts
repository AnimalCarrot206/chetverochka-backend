import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { resolveTraceId } from '../../../common/filters/all-exceptions.filter.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import type { AuthenticatedRequest } from '../authenticated-request.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractBearerToken(request: AuthenticatedRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? null;
}

function isExpiredJwtError(error: unknown): boolean {
  return error instanceof Error && error.name === 'TokenExpiredError';
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(request);
    if (token === null) {
      throw new ApiError(401, 'UNAUTHENTICATED');
    }

    let payload: Record<string, unknown>;
    try {
      payload = await this.jwtService.verifyAsync<Record<string, unknown>>(token);
    } catch (error: unknown) {
      if (isExpiredJwtError(error)) {
        throw new ApiError(401, 'SESSION_EXPIRED');
      }
      throw new ApiError(401, 'UNAUTHENTICATED');
    }

    const sub = payload.sub;
    const sid = payload.sid;
    if (
      typeof sub !== 'string' ||
      typeof sid !== 'string' ||
      !UUID_PATTERN.test(sub) ||
      !UUID_PATTERN.test(sid)
    ) {
      throw new ApiError(401, 'UNAUTHENTICATED');
    }

    const now = new Date();
    const [session, user] = await Promise.all([
      this.prisma.session.findUnique({
        where: { id: sid },
        select: { userId: true, revokedAt: true, expiresAt: true },
      }),
      this.prisma.user.findUnique({
        where: { id: sub },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          status: true,
          deletedAt: true,
        },
      }),
    ]);

    if (user === null) {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    if (user.deletedAt !== null) {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    if (user.status === 'BLOCKED') {
      throw new ApiError(403, 'ACCOUNT_BLOCKED');
    }
    if (session === null) {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    if (session.userId !== sub || session.revokedAt !== null || session.expiresAt <= now) {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    switch (user.status) {
      case 'ACTIVE':
        break;
      case 'PENDING':
        throw new ApiError(403, 'ACCOUNT_PENDING');
      case 'UNVERIFIED':
        throw new ApiError(403, 'EMAIL_UNVERIFIED');
      case 'REJECTED':
        throw new ApiError(403, 'FORBIDDEN');
      default:
        throw new ApiError(403, 'FORBIDDEN');
    }

    request.user = {
      id: user.id,
      role: user.role,
      sid,
      email: user.email,
      fullName: user.fullName,
      status: user.status,
    };
    request.requestId = resolveTraceId(request);
    return true;
  }
}
