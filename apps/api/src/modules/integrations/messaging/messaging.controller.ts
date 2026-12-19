import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public, RequirePermissions } from '../../../common/decorators';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../../common/auth/auth-user.interface';
import { MessagingService } from './messaging.service';
import { InstagramService } from './instagram/instagram.service';
import { WhatsAppService } from './whatsapp/whatsapp.service';

const typeSchema = z.object({
  type: z.enum(['WHATSAPP', 'TELEGRAM', 'INSTAGRAM']),
});

@Controller('messaging')
export class MessagingController {
  constructor(
    private readonly messaging: MessagingService,
    private readonly instagram: InstagramService,
    private readonly whatsapp: WhatsAppService,
  ) {}

  @Get('status')
  @RequirePermissions('integrations:manage')
  status() {
    return this.messaging.status();
  }

  @Post('connect')
  @RequirePermissions('integrations:manage')
  connect(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(typeSchema)) body: z.infer<typeof typeSchema>,
  ) {
    return this.messaging.connect(body.type, user.id, user.branchId);
  }

  @Post('disconnect')
  @RequirePermissions('integrations:manage')
  disconnect(@Body(new ZodValidationPipe(typeSchema)) body: z.infer<typeof typeSchema>) {
    return this.messaging.disconnect(body.type);
  }

  @Post('reconnect')
  @RequirePermissions('integrations:manage')
  reconnect(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(typeSchema)) body: z.infer<typeof typeSchema>,
  ) {
    return this.messaging.reconnect(body.type, user.id, user.branchId);
  }

  @Get('instagram/oauth-url')
  @RequirePermissions('integrations:manage')
  oauthUrl(@CurrentUser() user: AuthUser) {
    return this.instagram.getOAuthUrl(user.id, user.branchId);
  }

  @Get('instagram/callback')
  @Public()
  async oauthCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Query('error_reason') errorReason: string | undefined,
    @Res() res: Response,
  ) {
    const crmUrl = (
      process.env.CRM_PUBLIC_URL || 'https://kadamedu-crm.asan70526.workers.dev'
    ).replace(/\/+$/, '');
    const fail = (reason: string) =>
      res.redirect(
        `${crmUrl}/?tab=integrations&ig=error&reason=${encodeURIComponent(reason.slice(0, 64))}`,
      );

    if (error) {
      // Meta error codes only — never forward tokens/secrets.
      const reason = (errorReason || error || 'meta_denied').replace(/[^a-zA-Z0-9._-]/g, '_');
      return fail(reason);
    }
    if (!code) return fail('missing_code');
    if (!state) return fail('missing_state');

    try {
      await this.instagram.handleOAuthCallback(code, state);
      return res.redirect(`${crmUrl}/?tab=integrations&ig=connected`);
    } catch (err) {
      const message =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: string }).message || 'oauth_failed')
          : 'oauth_failed';
      const safe = message.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'oauth_failed';
      return fail(safe);
    }
  }

  @Get('instagram/webhook')
  @Public()
  verifyWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    const value = this.instagram.verifyWebhookChallenge(mode, token, challenge);
    if (value == null) {
      return res.status(403).send('Forbidden');
    }
    return res.status(200).send(value);
  }

  @Post('instagram/webhook')
  @Public()
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() body: unknown,
  ) {
    const raw =
      req.rawBody ||
      Buffer.from(typeof body === 'string' ? body : JSON.stringify(body ?? {}), 'utf8');
    if (!this.instagram.verifySignature(raw, signature)) {
      throw new UnauthorizedException('Invalid Meta signature');
    }
    await this.instagram.handleWebhook(body as Parameters<InstagramService['handleWebhook']>[0]);
    return { ok: true };
  }

  /** Debug helper: current WA QR if waiting (same as WS event). */
  @Get('whatsapp/qr')
  @RequirePermissions('integrations:manage')
  async whatsappQr() {
    const snap = await this.whatsapp.statusSnapshot();
    return {
      qr: snap.qr,
      qrDataUrl: snap.qrDataUrl,
      state: snap.state,
      accountLabel: snap.accountLabel,
    };
  }
}
