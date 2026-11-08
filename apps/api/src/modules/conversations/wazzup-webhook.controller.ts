import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Public } from '../../common/decorators';
import { WebhookProcessorService } from './webhook-processor.service';

@Controller('webhooks')
@SkipThrottle()
export class WazzupWebhookController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly processor: WebhookProcessorService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('wazzup')
  @HttpCode(200)
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ) {
    this.verify(authorization);

    const raw = request.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    const externalId = createHash('sha256').update(raw).digest('hex');

    try {
      const event = await this.prisma.webhookEvent.create({
        data: {
          provider: 'wazzup',
          externalId,
          payload: (body ?? {}) as Prisma.InputJsonValue,
        },
      });

      // Wazzup expects a fast 200. Processing runs in the background and is
      // retried by the scheduled worker if the process restarts.
      void this.processor.processEvent(event.id);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { ok: true, duplicate: true };
      }
      throw error;
    }

    return { ok: true };
  }

  private verify(authorization?: string): void {
    const expected =
      this.config.get<string>('WAZZUP_WEBHOOK_SECRET', '').trim() ||
      this.config.get<string>('WAZZUP_API_KEY', '').trim();

    if (!expected) {
      throw new UnauthorizedException(
        'Приём вебхуков Wazzup не настроен: задайте WAZZUP_API_KEY или WAZZUP_WEBHOOK_SECRET.',
      );
    }

    const provided = (authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!provided) throw new UnauthorizedException('Не передан заголовок авторизации вебхука');

    const actualHash = createHash('sha256').update(provided).digest();
    const expectedHash = createHash('sha256').update(expected).digest();
    if (!timingSafeEqual(actualHash, expectedHash)) {
      throw new UnauthorizedException('Неверная подпись вебхука');
    }
  }
}
