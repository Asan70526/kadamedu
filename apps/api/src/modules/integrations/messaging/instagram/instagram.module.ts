import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../../realtime/realtime.module';
import { SessionsService } from '../sessions/sessions.service';
import { MessagingGateway } from '../messaging.gateway';
import { InstagramService } from './instagram.service';

@Module({
  imports: [RealtimeModule],
  providers: [SessionsService, MessagingGateway, InstagramService],
  exports: [InstagramService],
})
export class InstagramModule {}
