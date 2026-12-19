import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  ChannelType,
  LeadSource,
  LeadStatus,
  MessageDirection,
  MessageStatus,
  MessageType,
  type Language,
} from '@prisma/client';
import { isValidPhone, normalizePhone } from '@kadamedu/shared';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { resolveUploadsDir } from '../../uploads/uploads.constants';
import { WhatsAppService } from './whatsapp/whatsapp.service';
import { TelegramService } from './telegram/telegram.service';
import { InstagramService } from './instagram/instagram.service';
import { MessagingGateway } from './messaging.gateway';
import type {
  ContactPresenceUpdate,
  InboundMessageInput,
  MessagingChannelKind,
  MessagingStatusPayload,
  OutboundSendInput,
  OutboundSendResult,
} from './messaging.types';

@Injectable()
export class MessagingService implements OnModuleInit {
  private readonly logger = new Logger(MessagingService.name);
  private readonly onlineClients = new Set<string>();
  /** channelId:externalId → expiresAt — skip Baileys/GramJS echo of CRM-sent messages */
  private readonly recentOutboundEcho = new Map<string, number>();
  private readonly uploadsDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppService,
    private readonly telegram: TelegramService,
    private readonly instagram: InstagramService,
    private readonly gateway: MessagingGateway,
    private readonly events: EventEmitter2,
    private readonly config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(this.config.get<string>('UPLOADS_DIR'));
  }

  isClientOnline(clientId: string | null | undefined): boolean {
    return Boolean(clientId && this.onlineClients.has(clientId));
  }

  onModuleInit(): void {
    this.whatsapp.setMessaging(this);
    this.telegram.setMessaging(this);
    this.instagram.setMessaging(this);
    void this.restoreAll();
  }

  private async restoreAll(): Promise<void> {
    await Promise.allSettled([
      this.whatsapp.restore(),
      this.telegram.restore(),
      this.instagram.restore(),
    ]);
  }

  async status(): Promise<{
    channels: MessagingStatusPayload[];
    disclaimer: string;
  }> {
    const [wa, tg, ig] = await Promise.all([
      this.whatsapp.statusSnapshot(),
      this.telegram.statusSnapshot(),
      this.instagram.statusSnapshot(),
    ]);
    return {
      channels: [wa, tg, ig],
      disclaimer:
        'WhatsApp (Baileys) и Telegram (GramJS) — неофициальные клиенты. Возможен бан аккаунта. Instagram — только Meta OAuth.',
    };
  }

  async connect(type: MessagingChannelKind, userId: string, branchId: string | null = null) {
    if (type === 'WHATSAPP') return this.whatsapp.connect(userId);
    if (type === 'TELEGRAM') return this.telegram.connect(userId);
    if (type === 'INSTAGRAM') return this.instagram.connect(userId, branchId);
    throw new BadRequestException('Неизвестный канал');
  }

  async disconnect(type: MessagingChannelKind) {
    if (type === 'WHATSAPP') return this.whatsapp.disconnect();
    if (type === 'TELEGRAM') return this.telegram.disconnect();
    if (type === 'INSTAGRAM') return this.instagram.disconnect();
    throw new BadRequestException('Неизвестный канал');
  }

  async reconnect(type: MessagingChannelKind, userId: string, branchId: string | null = null) {
    if (type === 'WHATSAPP') return this.whatsapp.reconnect(userId);
    if (type === 'TELEGRAM') return this.telegram.reconnect(userId);
    if (type === 'INSTAGRAM') return this.instagram.reconnect(userId, branchId);
    throw new BadRequestException('Неизвестный канал');
  }

  async sendViaChannel(input: OutboundSendInput): Promise<OutboundSendResult> {
    const channel = await this.prisma.channel.findUnique({ where: { id: input.channelId } });
    if (!channel || !channel.isActive) {
      throw new BadRequestException('Канал отключён');
    }
    let result: OutboundSendResult;
    if (channel.provider === 'baileys') result = await this.whatsapp.send(input);
    else if (channel.provider === 'gramjs') result = await this.telegram.send(input);
    else if (channel.provider === 'meta') result = await this.instagram.send(input);
    else {
      throw new ServiceUnavailableException(
        `Провайдер «${channel.provider}» больше не поддерживается. Подключите канал заново в «Интеграции».`,
      );
    }
    this.markOutboundEcho(input.channelId, result.externalId);
    return result;
  }

  markOutboundEcho(channelId: string, externalId: string): void {
    if (!channelId || !externalId) return;
    const key = `${channelId}:${externalId}`;
    this.recentOutboundEcho.set(key, Date.now() + 120_000);
    // Opportunistic cleanup of expired keys.
    if (this.recentOutboundEcho.size > 200) {
      const now = Date.now();
      for (const [k, expires] of this.recentOutboundEcho) {
        if (expires <= now) this.recentOutboundEcho.delete(k);
      }
    }
  }

  private consumeOutboundEcho(channelId: string, externalId: string): boolean {
    const key = `${channelId}:${externalId}`;
    const expires = this.recentOutboundEcho.get(key);
    if (expires == null) return false;
    this.recentOutboundEcho.delete(key);
    return expires > Date.now();
  }

  async ingestMessage(input: InboundMessageInput): Promise<void> {
    if (this.consumeOutboundEcho(input.channelId, input.externalMessageId)) {
      return;
    }

    const existing = await this.prisma.message.findFirst({
      where: { channelId: input.channelId, externalId: input.externalMessageId },
      select: { id: true },
    });
    if (existing) return;

    // CRM-sent messages are already stored; messenger "out/fromMe" echo must not create a 2nd row.
    if (input.direction === 'OUTBOUND') {
      const chatIds = [
        ...new Set(
          [input.externalChatId, ...(input.alternateChatIds || [])].filter(Boolean),
        ),
      ];
      const conversation = await this.prisma.conversation.findFirst({
        where: {
          channelId: input.channelId,
          externalChatId: { in: chatIds },
        },
        select: { id: true },
      });
      if (conversation) {
        const since = new Date(Date.now() - 60_000);
        const orphan = await this.prisma.message.findFirst({
          where: {
            conversationId: conversation.id,
            direction: MessageDirection.OUTBOUND,
            createdAt: { gte: since },
            OR: [{ externalId: null }, { externalId: input.externalMessageId }],
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true, externalId: true },
        });
        if (orphan) {
          if (!orphan.externalId) {
            await this.prisma.message.update({
              where: { id: orphan.id },
              data: {
                externalId: input.externalMessageId,
                status: MessageStatus.SENT,
                sentAt: input.timestamp || new Date(),
              },
            });
          }
          return;
        }
        // Same text sent a moment ago (echo after externalId already set).
        if (input.text?.trim()) {
          const sameText = await this.prisma.message.findFirst({
            where: {
              conversationId: conversation.id,
              direction: MessageDirection.OUTBOUND,
              text: input.text.trim(),
              createdAt: { gte: since },
            },
            select: { id: true },
          });
          if (sameText) return;
        }
      }
    }

    const client = await this.resolveClient(input);
    if (input.contactAvatarUrl) {
      void this.storeClientAvatar(client.id, input.contactAvatarUrl).catch(() => undefined);
    }
    if (input.contactOnline != null || input.contactLastSeenAt) {
      void this.applyClientPresence(client.id, {
        online: input.contactOnline,
        lastSeenAt: input.contactLastSeenAt,
      });
    }
    const lead = await this.resolveLead(client.id, input, client.managerId);

    const chatIds = [
      ...new Set(
        [input.externalChatId, ...(input.alternateChatIds || [])].filter(Boolean),
      ),
    ];

    let conversation = await this.prisma.conversation.findFirst({
      where: {
        channelId: input.channelId,
        externalChatId: { in: chatIds },
      },
    });

    const preview = (input.text || '').trim().slice(0, 180);
    const subject = input.contactName || (input.contactPhone ? `+${input.contactPhone.replace(/\D/g, '')}` : null);

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          channelId: input.channelId,
          externalChatId: input.externalChatId,
          clientId: client.id,
          leadId: lead?.id,
          assignedUserId: client.managerId,
          subject: subject || input.externalChatId,
          lastMessageAt: input.timestamp || new Date(),
          lastInboundAt: input.direction === 'INBOUND' ? input.timestamp || new Date() : undefined,
          unreadCount: input.direction === 'INBOUND' ? 1 : 0,
        },
      });
    } else {
      const targetChatId =
        conversation.externalChatId === input.externalChatId
          ? conversation.externalChatId
          : input.externalChatId;

      // If upgrading LID → PN and PN conversation already exists, merge into it.
      if (targetChatId !== conversation.externalChatId) {
        const other = await this.prisma.conversation.findUnique({
          where: {
            channelId_externalChatId: {
              channelId: input.channelId,
              externalChatId: targetChatId,
            },
          },
        });
        if (other && other.id !== conversation.id) {
          await this.prisma.message.updateMany({
            where: { conversationId: conversation.id },
            data: { conversationId: other.id },
          });
          await this.prisma.conversation.delete({ where: { id: conversation.id } }).catch(() => undefined);
          conversation = other;
        }
      }

      conversation = await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          externalChatId: targetChatId,
          clientId: client.id,
          leadId: lead?.id ?? conversation.leadId,
          subject: subject || conversation.subject,
          lastMessageAt: input.timestamp || new Date(),
          ...(input.direction === 'INBOUND'
            ? {
                lastInboundAt: input.timestamp || new Date(),
                unreadCount: { increment: 1 },
                status: 'OPEN',
              }
            : {}),
        },
      });
    }

    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        channelId: input.channelId,
        direction: input.direction === 'OUTBOUND' ? MessageDirection.OUTBOUND : MessageDirection.INBOUND,
        type: input.type ?? MessageType.TEXT,
        text: input.text ?? '',
        attachments: input.attachments?.length ? input.attachments : undefined,
        meta: {
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          contactAvatarUrl: input.contactAvatarUrl,
        },
        externalId: input.externalMessageId,
        status: MessageStatus.DELIVERED,
        sentAt: input.timestamp || new Date(),
        createdAt: input.timestamp || new Date(),
      },
      include: { senderUser: { select: { id: true, name: true } } },
    });

    this.gateway.emitMessageNew(conversation.id, message);
    const freshClient = await this.prisma.client.findUnique({
      where: { id: client.id },
      select: { id: true, parentName: true, phone: true, avatarUrl: true, lastSeenAt: true },
    });
    this.gateway.emitConversationUpdated({
      id: conversation.id,
      lastMessageAt: conversation.lastMessageAt,
      unreadCount: conversation.unreadCount,
      lastMessagePreview: preview || null,
      client: freshClient
        ? {
            ...freshClient,
            online: this.isClientOnline(freshClient.id),
          }
        : {
            id: client.id,
            parentName: client.parentName,
            phone: client.phone,
            avatarUrl: null,
            lastSeenAt: null,
            online: false,
          },
    });

    if (input.direction === 'INBOUND') {
      const leadId = conversation.leadId ?? lead?.id;
      if (leadId) {
        await this.prisma.lead
          .update({
            where: { id: leadId },
            data: { lastParentMessageAt: new Date(), followUpSentAt: null },
          })
          .catch(() => undefined);
      }
      this.events.emit('message.inbound', {
        conversationId: conversation.id,
        messageId: message.id,
        text: message.text,
        language: client.language,
        leadId: leadId ?? null,
      });
    }
  }

  async updateMessageStatus(
    externalId: string,
    status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
  ): Promise<void> {
    const message = await this.prisma.message.findFirst({
      where: { externalId },
      select: { id: true, conversationId: true },
    });
    if (!message) return;
    const updated = await this.prisma.message.update({
      where: { id: message.id },
      data: { status: MessageStatus[status] },
    });
    this.gateway.emitMessageStatus(message.conversationId, {
      id: updated.id,
      conversationId: message.conversationId,
      status: updated.status,
    });
  }

  async applyPresenceUpdate(update: ContactPresenceUpdate): Promise<void> {
    const chatIds = [
      ...new Set([update.externalChatId, ...(update.alternateChatIds || [])].filter(Boolean)),
    ];
    const conversation = await this.prisma.conversation.findFirst({
      where: {
        channelId: update.channelId,
        externalChatId: { in: chatIds },
      },
      select: { id: true, clientId: true },
    });
    if (!conversation?.clientId) return;

    if (update.avatarUrl) {
      await this.storeClientAvatar(conversation.clientId, update.avatarUrl).catch(() => undefined);
    }
    await this.applyClientPresence(conversation.clientId, {
      online: update.online,
      lastSeenAt: update.lastSeenAt,
    });

    const client = await this.prisma.client.findUnique({
      where: { id: conversation.clientId },
      select: { id: true, parentName: true, phone: true, avatarUrl: true, lastSeenAt: true },
    });
    if (!client) return;
    this.gateway.emitConversationUpdated({
      id: conversation.id,
      client: {
        ...client,
        online: this.isClientOnline(client.id),
      },
    });
  }

  async refreshConversationProfile(conversationId: string): Promise<{
    avatarUrl: string | null;
    lastSeenAt: Date | null;
    online: boolean;
  } | null> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        channelId: true,
        externalChatId: true,
        clientId: true,
        channel: { select: { type: true, provider: true } },
        client: { select: { id: true, avatarUrl: true, lastSeenAt: true } },
      },
    });
    if (!conversation?.clientId || !conversation.channel) return null;

    let avatarUrl: string | null | undefined;
    let lastSeenAt: Date | null | undefined;
    let online: boolean | undefined;

    if (conversation.channel.provider === 'baileys') {
      const peer = await this.whatsapp.refreshPeer(
        conversation.channelId,
        conversation.externalChatId,
      );
      avatarUrl = peer?.avatarUrl;
      lastSeenAt = peer?.lastSeenAt;
      online = peer?.online;
    } else if (conversation.channel.provider === 'gramjs') {
      const peer = await this.telegram.refreshPeer(conversation.externalChatId);
      avatarUrl = peer?.avatarUrl;
      lastSeenAt = peer?.lastSeenAt;
      online = peer?.online;
    }

    if (avatarUrl) {
      await this.storeClientAvatar(conversation.clientId, avatarUrl).catch(() => undefined);
    }
    if (online != null || lastSeenAt !== undefined) {
      await this.applyClientPresence(conversation.clientId, { online, lastSeenAt });
    }

    const client = await this.prisma.client.findUnique({
      where: { id: conversation.clientId },
      select: { id: true, parentName: true, phone: true, avatarUrl: true, lastSeenAt: true },
    });
    if (!client) return null;

    this.gateway.emitConversationUpdated({
      id: conversation.id,
      client: {
        ...client,
        online: this.isClientOnline(client.id),
      },
    });

    return {
      avatarUrl: client.avatarUrl,
      lastSeenAt: client.lastSeenAt,
      online: this.isClientOnline(client.id),
    };
  }

  private async applyClientPresence(
    clientId: string,
    input: { online?: boolean; lastSeenAt?: Date | null },
  ): Promise<void> {
    if (input.online === true) this.onlineClients.add(clientId);
    if (input.online === false) this.onlineClients.delete(clientId);

    const data: { lastSeenAt?: Date | null } = {};
    if (input.lastSeenAt !== undefined) data.lastSeenAt = input.lastSeenAt;
    else if (input.online === false) data.lastSeenAt = new Date();
    else if (input.online === true) data.lastSeenAt = new Date();

    if (Object.keys(data).length === 0) return;
    await this.prisma.client.update({ where: { id: clientId }, data }).catch(() => undefined);
  }

  private async storeClientAvatar(clientId: string, source: string): Promise<string | null> {
    // Already a local upload path.
    if (source.startsWith('/uploads/')) {
      await this.prisma.client.update({
        where: { id: clientId },
        data: { avatarUrl: source },
      });
      return source;
    }

    let buffer: Buffer | null = null;
    if (source.startsWith('data:')) {
      const match = /^data:image\/[a-zA-Z+]+;base64,(.+)$/.exec(source);
      if (match?.[1]) buffer = Buffer.from(match[1], 'base64');
    } else if (/^https?:\/\//i.test(source)) {
      const res = await fetch(source);
      if (!res.ok) return null;
      buffer = Buffer.from(await res.arrayBuffer());
    }
    if (!buffer?.length) return null;

    const dir = join(this.uploadsDir, 'avatars');
    await mkdir(dir, { recursive: true });
    const relative = `avatars/${clientId}.jpg`;
    await writeFile(join(this.uploadsDir, relative), buffer);
    const avatarUrl = `/uploads/${relative}`;
    await this.prisma.client.update({
      where: { id: clientId },
      data: { avatarUrl },
    });
    return avatarUrl;
  }

  private async resolveClient(input: InboundMessageInput): Promise<{
    id: string;
    parentName: string;
    phone: string;
    language: Language;
    managerId: string | null;
  }> {
    const rawDigits = (input.contactPhone || '').replace(/\D/g, '');
    const hasRealPhone = Boolean(rawDigits && isValidPhone(rawDigits) && rawDigits.length <= 13);
    const phoneNormalized = hasRealPhone
      ? normalizePhone(rawDigits)
      : `${input.channelType.toLowerCase()}:${input.externalChatId}`;
    const displayPhone = hasRealPhone
      ? normalizePhone(rawDigits)
      : input.contactUsername
        ? `@${input.contactUsername}`
        : 'номер неизвестен';
    const parentName =
      input.contactName?.trim() ||
      input.contactUsername?.trim() ||
      (hasRealPhone ? displayPhone : 'Клиент WhatsApp');

    const source =
      input.channelType === ChannelType.WHATSAPP
        ? LeadSource.WHATSAPP
        : input.channelType === ChannelType.INSTAGRAM
          ? LeadSource.INSTAGRAM
          : LeadSource.TELEGRAM;

    let existing = await this.prisma.client.findUnique({ where: { phoneNormalized } });

    // If we finally learned the real phone, merge LID-placeholder client into the real one.
    if (hasRealPhone && !existing) {
      const placeholders = await this.prisma.client.findMany({
        where: {
          OR: [
            { phoneNormalized: { startsWith: 'whatsapp:' } },
            { phone: { contains: '119' } },
            { parentName: { in: ['Клиент WhatsApp', 'Клиент'] } },
          ],
        },
        take: 20,
        orderBy: { updatedAt: 'desc' },
      });
      // Prefer placeholder tied to this chat via conversations.
      const linked = await this.prisma.conversation.findFirst({
        where: {
          channelId: input.channelId,
          externalChatId: { in: [input.externalChatId, ...(input.alternateChatIds || [])] },
          clientId: { not: null },
        },
        select: { clientId: true },
      });
      if (linked?.clientId) {
        existing =
          (await this.prisma.client.findUnique({ where: { id: linked.clientId } })) ?? null;
      } else if (placeholders.length === 1) {
        existing = placeholders[0] ?? null;
      }
    }

    if (existing) {
      const placeholderPhone =
        existing.phoneNormalized.startsWith('whatsapp:') ||
        existing.phoneNormalized.startsWith('telegram:') ||
        existing.phoneNormalized.startsWith('instagram:') ||
        existing.phoneNormalized.replace(/\D/g, '').length > 13 ||
        /неизвестен|@lid/i.test(existing.phone);
      const shouldUpgradePhone = hasRealPhone && (placeholderPhone || existing.phoneNormalized !== phoneNormalized);
      const shouldUpgradeName =
        Boolean(input.contactName?.trim()) &&
        (existing.parentName.startsWith('Клиент') ||
          existing.parentName === existing.phone ||
          /неизвестен/i.test(existing.parentName) ||
          existing.parentName.length <= 3);

      try {
        return await this.prisma.client.update({
          where: { id: existing.id },
          data: {
            lastContactAt: new Date(),
            ...(shouldUpgradePhone ? { phone: displayPhone, phoneNormalized } : {}),
            ...(shouldUpgradeName ? { parentName: input.contactName!.trim() } : {}),
            ...(input.contactLastSeenAt ? { lastSeenAt: input.contactLastSeenAt } : {}),
          },
          select: { id: true, parentName: true, phone: true, language: true, managerId: true },
        });
      } catch {
        // Unique conflict on phoneNormalized — use the already-correct client if present.
        if (hasRealPhone) {
          const byPhone = await this.prisma.client.findUnique({
            where: { phoneNormalized },
            select: { id: true, parentName: true, phone: true, language: true, managerId: true },
          });
          if (byPhone) return byPhone;
        }
        return {
          id: existing.id,
          parentName: existing.parentName,
          phone: existing.phone,
          language: existing.language,
          managerId: existing.managerId,
        };
      }
    }

    return this.prisma.client.create({
      data: {
        parentName,
        phone: displayPhone,
        phoneNormalized,
        source,
        language: 'RU',
        consentAt: new Date(),
        lastContactAt: new Date(),
        ...(input.contactLastSeenAt ? { lastSeenAt: input.contactLastSeenAt } : {}),
      },
      select: { id: true, parentName: true, phone: true, language: true, managerId: true },
    });
  }

  private async resolveLead(
    clientId: string,
    input: InboundMessageInput,
    managerId: string | null,
  ) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { parentName: true, phone: true, branchId: true },
    });
    if (!client) return null;

    const open = await this.prisma.lead.findFirst({
      where: {
        clientId,
        status: { notIn: [LeadStatus.ENROLLED, LeadStatus.REJECTED] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (open) {
      const badLead =
        open.parentName.length <= 3 ||
        open.parentName.startsWith('Клиент') ||
        /неизвестен|@lid/i.test(open.phone) ||
        open.phone.replace(/\D/g, '').length > 13;
      if (badLead && (client.parentName !== open.parentName || client.phone !== open.phone)) {
        return this.prisma.lead.update({
          where: { id: open.id },
          data: { parentName: client.parentName, phone: client.phone },
        });
      }
      return open;
    }

    const source =
      input.channelType === ChannelType.WHATSAPP
        ? LeadSource.WHATSAPP
        : input.channelType === ChannelType.INSTAGRAM
          ? LeadSource.INSTAGRAM
          : LeadSource.TELEGRAM;

    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: {
          clientId,
          managerId,
          branchId: client.branchId,
          parentName: client.parentName,
          phone: client.phone,
          childName: '',
          comment: `Обращение через ${input.channelType}: ${(input.text || 'вложение').slice(0, 300)}`,
          source,
          status: LeadStatus.NEW,
          kanbanPosition: Date.now(),
        },
      });
      await tx.leadStageHistory.create({
        data: {
          leadId: lead.id,
          toStatus: LeadStatus.NEW,
          note: 'Создана из входящего сообщения',
        },
      });
      return lead;
    });
  }
}
