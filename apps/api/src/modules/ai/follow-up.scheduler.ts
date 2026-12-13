import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AiMode, LeadStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsService } from '../conversations/conversations.service';
import { LeadsService } from '../leads/leads.service';
import { AuditService } from '../audit/audit.service';

const TZ = 'Asia/Almaty';
const REMINDER_AFTER_MS = 36 * 60 * 60 * 1000; // ~36h (within 24–48h window)
const LOST_AFTER_MS = 72 * 60 * 60 * 1000;

@Injectable()
export class FollowUpScheduler {
  private readonly logger = new Logger(FollowUpScheduler.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ConversationsService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  @Cron('*/15 * * * *', { timeZone: TZ })
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.sendReminders();
      await this.closeNoResponse();
    } catch (error) {
      this.logger.error(
        `Follow-up scheduler failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async sendReminders(): Promise<void> {
    const cutoff = new Date(Date.now() - REMINDER_AFTER_MS);
    const leads = await this.prisma.lead.findMany({
      where: {
        doNotContact: false,
        followUpSentAt: null,
        closedAt: null,
        status: {
          notIn: [LeadStatus.ENROLLED, LeadStatus.REJECTED],
        },
        lastParentMessageAt: { lte: cutoff, not: null },
        conversations: {
          some: {
            aiEnabled: true,
            aiMode: AiMode.AUTO,
            status: { not: 'CLOSED' },
          },
        },
      },
      include: {
        conversations: {
          where: { aiEnabled: true, aiMode: AiMode.AUTO, status: { not: 'CLOSED' } },
          orderBy: { lastMessageAt: 'desc' },
          take: 1,
        },
      },
      take: 40,
    });

    for (const lead of leads) {
      const conversation = lead.conversations[0];
      if (!conversation) continue;
      const text =
        'Здравствуйте! Напоминаем о себе — остались ли у вас вопросы по обучению в KADAMEDU? Можем подсказать по платному формату или ваучеру OQU.';
      try {
        await this.conversations.sendAi(conversation.id, text);
        await this.prisma.lead.update({
          where: { id: lead.id },
          data: { followUpSentAt: new Date() },
        });
        await this.audit.log({
          type: 'AI_FOLLOWUP_SENT',
          entity: 'Lead',
          entityId: lead.id,
          leadId: lead.id,
          conversationId: conversation.id,
          message: 'AI follow-up reminder sent',
        });
      } catch (error) {
        this.logger.warn(
          `Follow-up send failed lead=${lead.id}: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }
  }

  private async closeNoResponse(): Promise<void> {
    const cutoff = new Date(Date.now() - LOST_AFTER_MS);
    const leads = await this.prisma.lead.findMany({
      where: {
        doNotContact: false,
        closedAt: null,
        status: {
          notIn: [LeadStatus.ENROLLED, LeadStatus.REJECTED],
        },
        lastParentMessageAt: { lte: cutoff, not: null },
        conversations: {
          some: {
            aiEnabled: true,
            aiMode: AiMode.AUTO,
          },
        },
      },
      take: 40,
    });

    for (const lead of leads) {
      try {
        await this.leads.applyAiTransition({
          leadId: lead.id,
          nextStatus: LeadStatus.REJECTED,
          lostReasonCode: 'NO_RESPONSE_72H',
          lostReason: 'Нет ответа родителя 72 часа (Asia/Almaty)',
          note: 'AI:NO_RESPONSE_72H',
        });
      } catch (error) {
        this.logger.warn(
          `72h close failed lead=${lead.id}: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }
  }
}
