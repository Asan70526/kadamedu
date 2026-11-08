import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../../realtime/realtime.module';
import { SessionsService } from '../sessions/sessions.service';
import { MessagingGateway } from '../messaging.gateway';
import { TelegramService } from './telegram.service';

@Module({
  imports: [RealtimeModule],
  providers: [SessionsService, MessagingGateway, TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}
