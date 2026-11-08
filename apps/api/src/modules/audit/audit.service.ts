import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface AuditLogInput {
  type: string;
  entity: string;
  entityId: string;
  actorId?: string | null;
  leadId?: string | null;
  clientId?: string | null;
  conversationId?: string | null;
  message?: string;
  meta?: Prisma.InputJsonValue;
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(input: AuditLogInput): Promise<void> {
    try {
      await this.prisma.activity.create({
        data: {
          type: input.type,
          entity: input.entity,
          entityId: input.entityId,
          actorId: input.actorId ?? null,
          leadId: input.leadId ?? null,
          clientId: input.clientId ?? null,
          conversationId: input.conversationId ?? null,
          message: input.message ?? '',
          meta: input.meta,
          ip: input.ip,
          userAgent: input.userAgent,
        },
      });
    } catch {
      // Audit must never break the main business operation.
    }
  }
}
