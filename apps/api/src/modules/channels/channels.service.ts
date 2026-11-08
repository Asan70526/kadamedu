import { Injectable, NotFoundException } from '@nestjs/common';
import { ChannelStatus, ChannelType } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

export const channelUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
});

@Injectable()
export class ChannelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.channel.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
      include: { _count: { select: { conversations: true, messages: true } } },
    });
  }

  async integrationStatus() {
    const channels = await this.prisma.channel.findMany({
      select: {
        id: true,
        type: true,
        name: true,
        status: true,
        statusMessage: true,
        accountLabel: true,
        provider: true,
        externalChannelId: true,
        isActive: true,
      },
    });

    const types: ChannelType[] = [ChannelType.WHATSAPP, ChannelType.TELEGRAM, ChannelType.INSTAGRAM];
    const byType = types.map((type) => {
      const rows = channels.filter((channel) => channel.type === type);
      const native = rows.find((row) => ['baileys', 'gramjs', 'meta'].includes(row.provider));
      const configured = Boolean(
        native &&
          (native.status === ChannelStatus.CONNECTED || native.status === ChannelStatus.CONNECTING),
      );
      return {
        type,
        configured,
        provider: native?.provider ?? null,
        accountLabel: native?.accountLabel ?? null,
        keyHint: null,
        total: rows.length,
        connected: rows.filter((channel) => channel.status === ChannelStatus.CONNECTED).length,
        channels: rows,
      };
    });

    return {
      configured: byType.some((row) => row.configured),
      byType,
      channelList: channels,
      channels: {
        total: channels.length,
        connected: channels.filter((channel) => channel.status === ChannelStatus.CONNECTED).length,
        error: channels.filter((channel) => channel.status === ChannelStatus.ERROR).length,
      },
      notice: 'Подключение через QR/OAuth: /api/v1/messaging/* (Green-API и Wazzup отключены).',
    };
  }

  async update(
    id: string,
    input: z.infer<typeof channelUpdateSchema>,
    actor: AuthUser,
    meta: RequestMeta,
  ) {
    const existing = await this.prisma.channel.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Канал не найден');

    const updated = await this.prisma.channel.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    await this.audit.log({
      type: 'CHANNEL_UPDATED',
      entity: 'Channel',
      entityId: id,
      actorId: actor.id,
      message: `Обновлён канал ${updated.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return updated;
  }
}
