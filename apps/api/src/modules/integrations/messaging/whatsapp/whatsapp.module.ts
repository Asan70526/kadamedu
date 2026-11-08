import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../../realtime/realtime.module';
import { SessionsService } from '../sessions/sessions.service';
import { MessagingGateway } from '../messaging.gateway';
import { WhatsAppService } from './whatsapp.service';

@Module({
  imports: [RealtimeModule],
  providers: [SessionsService, MessagingGateway, WhatsAppService],
  exports: [WhatsAppService, SessionsService, MessagingGateway],
})
export class WhatsAppModule {}
