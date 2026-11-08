import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AutomationModule } from '../automation/automation.module';
import { MessagingModule } from '../integrations/messaging/messaging.module';
import { ConversationsController } from './conversations.controller';
import { ConversationsService } from './conversations.service';
import { WebhookProcessorService } from './webhook-processor.service';

@Module({
  imports: [ChannelsModule, RealtimeModule, AutomationModule, MessagingModule],
  controllers: [ConversationsController],
  providers: [ConversationsService, WebhookProcessorService],
  exports: [ConversationsService, WebhookProcessorService],
})
export class ConversationsModule {}
