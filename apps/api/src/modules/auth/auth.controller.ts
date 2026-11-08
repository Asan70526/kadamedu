import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { changePasswordSchema, loginSchema, type LoginInput } from '@kadamedu/shared';
import type { z } from 'zod';
import { CurrentUser, Public } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getRequestMeta } from '../../common/utils/request';
import type { AuthUser } from '../../common/auth/auth-user.interface';
import { AuthService } from './auth.service';

const REFRESH_COOKIE = 'kad_refresh';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  private cookieOptions(): CookieOptions {
    const days = Number(this.config.get<string>('JWT_REFRESH_TTL_DAYS', '30')) || 30;
    const domain = this.config.get<string>('COOKIE_DOMAIN', '');
    return {
      httpOnly: true,
      secure: this.config.get<string>('COOKIE_SECURE', 'false') === 'true',
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      maxAge: days * 86_400_000,
      ...(domain ? { domain } : {}),
    };
  }

  private setRefreshCookie(response: Response, token: string): void {
    response.cookie(REFRESH_COOKIE, token, this.cookieOptions());
  }

  private clearRefreshCookie(response: Response): void {
    const { maxAge: _maxAge, ...options } = this.cookieOptions();
    response.clearCookie(REFRESH_COOKIE, options);
  }

  /** Blocks cross-site cookie abuse even if SameSite is relaxed by a browser. */
  private assertAllowedOrigin(request: Request): void {
    const origin = request.headers.origin;
    if (!origin) return;
    const allowed = (this.config.get<string>('CORS_ORIGINS', '') || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!allowed.includes(origin)) {
      throw new ForbiddenException('Недопустимый источник запроса');
    }
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.login(body.email, body.password, getRequestMeta(request));
    this.setRefreshCookie(response, result.refreshToken);
    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresIn: result.accessTokenExpiresIn,
      user: result.user,
    };
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() request: Request,
    @Body() body: { refreshToken?: string } | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.assertAllowedOrigin(request);
    const cookies = request.cookies as Record<string, string> | undefined;
    const rawToken = body?.refreshToken?.trim() || cookies?.[REFRESH_COOKIE];
    if (!rawToken) throw new UnauthorizedException('Сессия не найдена');

    const result = await this.auth.refresh(rawToken, getRequestMeta(request));
    this.setRefreshCookie(response, result.refreshToken);
    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresIn: result.accessTokenExpiresIn,
      user: result.user,
    };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.assertAllowedOrigin(request);
    const cookies = request.cookies as Record<string, string> | undefined;
    await this.auth.logout(cookies?.[REFRESH_COOKIE], null);
    this.clearRefreshCookie(response);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Post('change-password')
  @HttpCode(200)
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(changePasswordSchema))
    body: z.infer<typeof changePasswordSchema>,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const meta = getRequestMeta(request);
    const result = this.auth.changePassword(user.id, body.currentPassword, body.newPassword, meta);
    this.clearRefreshCookie(response);
    return result;
  }
}
