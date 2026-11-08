import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../realtime/realtime.module';
import { MessagingController } from './messaging.controller';
import { MessagingGateway } from './messaging.gateway';
import { MessagingService } from './messaging.service';
import { SessionsService } from './sessions/sessions.service';
import { WhatsAppService } from './whatsapp/whatsapp.service';
import { TelegramService } from './telegram/telegram.service';
import { InstagramService } from './instagram/instagram.service';

@Module({
  imports: [RealtimeModule],
  controllers: [MessagingController],
  providers: [
    SessionsService,
    MessagingGateway,
    WhatsAppService,
    TelegramService,
    InstagramService,
    MessagingService,
  ],
  exports: [MessagingService, WhatsAppService, TelegramService, InstagramService],
})
export class MessagingModule {}
