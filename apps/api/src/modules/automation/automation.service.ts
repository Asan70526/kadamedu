import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { automationRuleSchema, type AutomationKey } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

@Injectable()
export class AutomationService implements OnModuleInit {
  private readonly logger = new Logger(AutomationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureAlwaysOn();
    } catch (error) {
      this.logger.warn(
        `ensureAlwaysOn failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  async list() {
    const rows = await this.prisma.automationRule.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map((row) => ({ ...row, isEnabled: true }));
  }

  async update(
    key: string,
    input: z.infer<typeof automationRuleSchema>,
    actor: AuthUser,
    meta: RequestMeta,
  ) {
    const rule = await this.prisma.automationRule.findUnique({ where: { key } });
    if (!rule) throw new NotFoundException('Сценарий не найден');

    // Product policy: automation stays always on; only config JSON may change.
    const updated = await this.prisma.automationRule.update({
      where: { key },
      data: {
        isEnabled: true,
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
      message: `${updated.name}: всегда включено`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return updated;
  }

  async isEnabled(_key: AutomationKey): Promise<boolean> {
    return true;
  }

  /** Ensure every rule is enabled (idempotent boot/repair). */
  async ensureAlwaysOn(): Promise<void> {
    await this.prisma.automationRule.updateMany({ data: { isEnabled: true } });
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
