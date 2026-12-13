import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AutomationModule } from '../automation/automation.module';
import { LeadsModule } from '../leads/leads.module';
import { OquModule } from '../oqu/oqu.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { FollowUpScheduler } from './follow-up.scheduler';
import { AiOutboxScheduler } from './ai-outbox.scheduler';
import { AiSalesAnalyticsService } from './ai-sales-analytics.service';

@Module({
  imports: [ConversationsModule, RealtimeModule, AutomationModule, LeadsModule, OquModule],
  controllers: [AiController],
  providers: [AiService, FollowUpScheduler, AiOutboxScheduler, AiSalesAnalyticsService],
  exports: [AiService, AiSalesAnalyticsService],
})
export class AiModule {}
