import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { BEARER_PREFIX } from '../auth.constants';
import type { JwtPayload } from '../auth.types';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string>; user?: JwtPayload }>();
    const token = this.extractBearerToken(request.headers?.authorization);

    if (isPublic) {
      // Optional authentication: a valid token identifies the caller (e.g. the
      // owner of a non-ready video); a missing or invalid one keeps the request
      // anonymous instead of rejecting a public route.
      if (token) {
        request.user = await this.verify(token);
      }
      return true;
    }

    if (!token) {
      throw new UnauthorizedException();
    }
    const payload = await this.verify(token);
    if (!payload) {
      throw new UnauthorizedException();
    }
    request.user = payload;
    return true;
  }

  private extractBearerToken(header: string | undefined): string | undefined {
    if (!header || !header.startsWith(BEARER_PREFIX)) return undefined;
    return header.slice(BEARER_PREFIX.length);
  }

  /** Returns the payload of a valid token, `undefined` for an invalid one. */
  private async verify(token: string): Promise<JwtPayload | undefined> {
    try {
      return await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      return undefined;
    }
  }
}
