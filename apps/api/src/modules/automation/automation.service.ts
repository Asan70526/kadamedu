import { Injectable, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { automationRuleSchema, type AutomationKey } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

@Injectable()
export class AutomationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  list() {
    return this.prisma.automationRule.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async update(
    key: string,
    input: z.infer<typeof automationRuleSchema>,
    actor: AuthUser,
    meta: RequestMeta,
  ) {
    const rule = await this.prisma.automationRule.findUnique({ where: { key } });
    if (!rule) throw new NotFoundException('Сценарий не найден');

    const updated = await this.prisma.automationRule.update({
      where: { key },
      data: {
        isEnabled: input.isEnabled,
        ...(input.config !== undefined
          ? { config: input.config as Prisma.InputJsonValue }
          : {}),
      },
    });

    await this.audit.log({
      type: 'AUTOMATION_RULE_UPDATED',
      entity: 'AutomationRule',
      entityId: updated.id,
      actorId: actor.id,
      message: `${updated.name}: ${updated.isEnabled ? 'включено' : 'отключено'}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return updated;
  }

  async isEnabled(key: AutomationKey): Promise<boolean> {
    const rule = await this.prisma.automationRule.findUnique({
      where: { key },
      select: { isEnabled: true },
    });
    return rule?.isEnabled ?? false;
  }

  @OnEvent('lead.created')
  handleLeadCreated(payload: { leadId: string; managerId: string | null }): void {
    this.realtime.emitToInbox('lead.created', payload);
    if (payload.managerId) {
      this.realtime.emitToUser(payload.managerId, 'notification.new', {
        type: 'LEAD_NEW',
        leadId: payload.leadId,
      });
    }
  }

  @OnEvent('lead.updated')
  handleLeadUpdated(payload: { leadId: string; managerId: string | null }): void {
    this.realtime.emitToInbox('lead.updated', payload);
  }

  @OnEvent('lead.assigned')
  handleLeadAssigned(payload: { leadId: string; managerId: string | null }): void {
    this.realtime.emitToInbox('lead.assigned', payload);
    if (payload.managerId) {
      this.realtime.emitToUser(payload.managerId, 'notification.new', {
        type: 'LEAD_ASSIGNED',
        leadId: payload.leadId,
      });
    }
  }

  @OnEvent('lead.status_changed')
  handleLeadStatus(payload: { leadId: string; from: string; to: string }): void {
    this.realtime.emitToInbox('lead.status_changed', payload);
  }
}
