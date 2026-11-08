import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  ConversationStatus,
  LeadSource,
  LeadStatus,
  MessageDirection,
  MessageStatus,
  MessageType,
  Prisma,
} from '@prisma/client';
import { AiMode, normalizePhone, type Language } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

interface WazzupMessage {
  messageId?: string;
  channelId?: string;
  chatType?: string;
  chatId?: string;
  dateTime?: string;
  type?: string;
  status?: string;
  text?: string;
  contentUri?: string;
  authorName?: string;
  authorId?: string;
  isEcho?: boolean;
  isEdited?: boolean;
  isDeleted?: boolean;
  contact?: { name?: string; avatarUri?: string; username?: string; phone?: string };
  error?: { error?: string; description?: string };
  oldInfo?: { oldText?: string };
}

interface WazzupStatus {
  messageId?: string;
  status?: string;
  error?: { error?: string; description?: string };
}

interface WazzupChannelUpdate {
  channelId?: string;
  state?: string;
  qr?: string;
}

interface WazzupPayload {
  test?: boolean;
  messages?: WazzupMessage[];
  statuses?: WazzupStatus[];
  channelsUpdates?: WazzupChannelUpdate[];
}

@Injectable()
export class WebhookProcessorService {
  private readonly logger = new Logger(WebhookProcessorService.name);
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly events: EventEmitter2,
  ) {}

  async processEvent(eventId: string): Promise<void> {
    if (this.inFlight.has(eventId)) return;
    this.inFlight.add(eventId);
    try {
      const event = await this.prisma.webhookEvent.findUnique({ where: { id: eventId } });
      if (!event || event.processedAt) return;

      const payload = event.payload as unknown as WazzupPayload;
      if (payload?.test) {
        await this.prisma.webhookEvent.update({
          where: { id: eventId },
          data: { processedAt: new Date() },
        });
        return;
      }

      if (Array.isArray(payload.messages)) {
        for (const message of payload.messages) {
          await this.processMessage(message);
        }
      }
      if (Array.isArray(payload.statuses)) {
        for (const status of payload.statuses) {
          await this.processStatus(status);
        }
      }
      if (Array.isArray(payload.channelsUpdates)) {
        for (const update of payload.channelsUpdates) {
          await this.processChannelUpdate(update);
        }
      }

      await this.prisma.webhookEvent.update({
        where: { id: eventId },
        data: { processedAt: new Date(), error: null },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Неизвестная ошибка обработки вебхука';
      this.logger.error(`Webhook ${eventId} failed: ${message}`);
      await this.prisma.webhookEvent
        .update({ where: { id: eventId }, data: { error: message.slice(0, 500) } })
        .catch(() => undefined);
    } finally {
      this.inFlight.delete(eventId);
    }
  }

  @Interval(20_000)
  async processPending(): Promise<void> {
    const events = await this.prisma.webhookEvent.findMany({
      where: { provider: 'wazzup', processedAt: null, error: null },
      orderBy: { createdAt: 'asc' },
      take: 20,
      select: { id: true },
    });
    for (const event of events) {
      await this.processEvent(event.id);
    }
  }

  private async processMessage(input: WazzupMessage): Promise<void> {
    if (!input.messageId || !input.channelId || !input.chatId) return;
    if (['whatsgroup', 'telegroup', 'maxgroup', 'vk', 'avito', 'viber', 'max'].includes(input.chatType ?? '')) {
      // Group and unsupported transports are intentionally not merged into 1:1 client cards.
      return;
    }

    const channel = await this.resolveChannel(input.channelId, input.chatType);
    if (!channel) return;

    const clientInfo = await this.resolveClient(channel.type, input);
    const language = clientInfo.language;
    const lead = await this.resolveLead(clientInfo.id, channel.type, input, clientInfo.managerId);

    const settings = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    const defaultMode = (settings?.defaultMode ?? 'SUGGEST') as AiMode;

    let conversation = await this.prisma.conversation.findUnique({
      where: {
        channelId_externalChatId: { channelId: channel.id, externalChatId: input.chatId },
      },
    });

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          channelId: channel.id,
          externalChatId: input.chatId,
          clientId: clientInfo.id,
          leadId: lead?.id ?? null,
          status: ConversationStatus.OPEN,
          aiMode: defaultMode,
          aiEnabled: defaultMode !== 'MANUAL',
          subject: input.contact?.name ?? input.contact?.username ?? null,
          lastMessageAt: new Date(),
          lastInboundAt: input.isEcho ? null : new Date(),
        },
      });
      this.realtime.emitToInbox('conversation.created', conversation);
      this.events.emit('conversation.created', { conversationId: conversation.id });
    } else {
      conversation = await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          clientId: conversation.clientId ?? clientInfo.id,
          leadId: conversation.leadId ?? lead?.id ?? null,
          lastMessageAt: new Date(),
          ...(input.isEcho ? {} : { lastInboundAt: new Date(), unreadCount: { increment: 1 } }),
        },
      });
    }

    const direction = input.isEcho ? MessageDirection.OUTBOUND : MessageDirection.INBOUND;
    const type = this.mapType(input.type);
    const status = this.mapMessageStatus(input.status, input.isEcho ? 'SENT' : 'DELIVERED');
    const attachment = input.contentUri
      ? [
          {
            url: input.contentUri,
            name: input.type ?? 'file',
            mimeType: '',
            size: 0,
          },
        ]
      : undefined;

    const existing = await this.prisma.message.findUnique({
      where: { channelId_externalId: { channelId: channel.id, externalId: input.messageId } },
    });

    if (existing) {
      if (input.isDeleted) {
        const deleted = await this.prisma.message.update({
          where: { id: existing.id },
          data: { text: '[Сообщение удалено]', type: MessageType.SYSTEM },
        });
        this.realtime.emitToConversation(conversation.id, 'message.updated', deleted);
        return;
      }
      const updated = await this.prisma.message.update({
        where: { id: existing.id },
        data: {
          ...(input.isEdited && input.text ? { text: input.text, type: MessageType.TEXT } : {}),
          status,
          ...(input.error?.description ? { error: input.error.description } : {}),
        },
      });
      this.realtime.emitToConversation(conversation.id, 'message.updated', updated);
      if (direction === MessageDirection.INBOUND && input.text) {
        this.events.emit('message.inbound', {
          conversationId: conversation.id,
          messageId: updated.id,
          text: updated.text,
          language,
        });
      }
      return;
    }

    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        channelId: channel.id,
        direction,
        type,
        text: input.text ?? '',
        attachments: attachment,
        externalId: input.messageId,
        status,
        error: input.error?.description ?? null,
        isInternalNote: false,
        ...(direction === MessageDirection.OUTBOUND && input.authorId
          ? { senderUserId: await this.matchUserId(input.authorId) }
          : {}),
        sentAt: input.dateTime ? new Date(input.dateTime) : new Date(),
      },
      include: { senderUser: { select: { id: true, name: true } } },
    });

    this.realtime.emitToConversation(conversation.id, 'message.new', message);

    if (direction === MessageDirection.INBOUND) {
      await this.prisma.notification.createMany({
        data: (
          await this.prisma.user.findMany({
            where: { isActive: true, role: { in: ['ADMIN', 'MANAGER'] } },
            select: { id: true },
          })
        ).map((user) => ({
          userId: user.id,
          type: 'MESSAGE_NEW',
          title: `Новое сообщение · ${channel.type}`,
          body: input.text?.slice(0, 160) ?? 'Вложение',
          entity: 'Conversation',
          entityId: conversation.id,
        })),
      }).catch(() => undefined);

      this.events.emit('message.inbound', {
        conversationId: conversation.id,
        messageId: message.id,
        text: message.text,
        language,
      });
    }
  }

  private async resolveChannel(externalChannelId: string, chatType?: string) {
    const existing = await this.prisma.channel.findFirst({
      where: { provider: 'wazzup', externalChannelId },
    });
    if (existing) return existing;

    const type = this.mapChannelType(chatType);
    if (!type) return null;

    const created = await this.prisma.channel.create({
      data: {
        type,
        name: `Wazzup · ${externalChannelId.slice(0, 8)}`,
        provider: 'wazzup',
        externalChannelId,
        status: 'CONNECTED',
        statusMessage: 'discovered_from_webhook',
        isActive: true,
      },
    });
    this.logger.log(`Discovered Wazzup channel ${externalChannelId} (${chatType})`);
    return created;
  }

  private async resolveClient(
    channelType: string,
    message: WazzupMessage,
  ): Promise<{ id: string; language: Language; managerId: string | null }> {
    const rawPhone =
      this.digits(message.contact?.phone) ||
      (['WHATSAPP', 'TELEGRAM'].includes(channelType) ? this.digits(message.chatId) : '');
    const phoneNormalized = rawPhone
      ? normalizePhone(rawPhone)
      : `${channelType.toLowerCase()}:${message.chatId}`;
    const displayPhone = rawPhone
      ? `+${rawPhone}`
      : message.contact?.username
        ? `@${message.contact.username}`
        : (message.chatId ?? '');
    const parentName =
      message.contact?.name?.trim() ||
      message.contact?.username?.trim() ||
      displayPhone ||
      'Клиент из мессенджера';

    const source =
      channelType === 'WHATSAPP'
        ? LeadSource.WHATSAPP
        : channelType === 'INSTAGRAM'
          ? LeadSource.INSTAGRAM
          : LeadSource.TELEGRAM;

    const existing = await this.prisma.client.findUnique({ where: { phoneNormalized } });
    if (existing) {
      const updated = await this.prisma.client.update({
        where: { id: existing.id },
        data: {
          lastContactAt: new Date(),
          ...(existing.parentName.startsWith('Клиент') || existing.parentName === displayPhone
            ? { parentName }
            : {}),
        },
        select: { id: true, language: true, managerId: true },
      });
      return { id: updated.id, language: updated.language, managerId: updated.managerId };
    }

    const created = await this.prisma.client.create({
      data: {
        parentName,
        phone: displayPhone || message.chatId || 'unknown',
        phoneNormalized,
        source,
        language: 'RU',
        consentAt: new Date(),
        lastContactAt: new Date(),
      },
      select: { id: true, language: true, managerId: true },
    });
    return { id: created.id, language: created.language, managerId: created.managerId };
  }

  private async resolveLead(
    clientId: string,
    channelType: string,
    message: WazzupMessage,
    managerId: string | null,
  ) {
    const open = await this.prisma.lead.findFirst({
      where: {
        clientId,
        status: { notIn: [LeadStatus.ENROLLED, LeadStatus.REJECTED] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (open) return open;

    const source =
      channelType === 'WHATSAPP'
        ? LeadSource.WHATSAPP
        : channelType === 'INSTAGRAM'
          ? LeadSource.INSTAGRAM
          : LeadSource.TELEGRAM;

    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { parentName: true, phone: true, branchId: true },
    });
    if (!client) return null;

    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: {
          clientId,
          managerId,
          branchId: client.branchId,
          parentName: client.parentName,
          phone: client.phone,
          childName: '',
          comment: `Обращение через ${channelType === 'WHATSAPP' ? 'WhatsApp' : channelType === 'INSTAGRAM' ? 'Instagram' : 'Telegram'}: ${message.text?.slice(0, 300) ?? 'вложение'}`,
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

  private async processStatus(input: WazzupStatus): Promise<void> {
    if (!input.messageId) return;
    const message = await this.prisma.message.findFirst({
      where: { externalId: input.messageId },
      include: { conversation: { select: { id: true } } },
    });
    if (!message) return;

    const status = this.mapMessageStatus(input.status, 'SENT');
    const updated = await this.prisma.message.update({
      where: { id: message.id },
      data: {
        status,
        ...(input.error?.description ? { error: input.error.description } : {}),
      },
    });
    this.realtime.emitToConversation(message.conversationId, 'message.status', {
      id: updated.id,
      conversationId: message.conversationId,
      status: updated.status,
      error: updated.error,
    });
  }

  private async processChannelUpdate(update: WazzupChannelUpdate): Promise<void> {
    if (!update.channelId) return;
    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'wazzup', externalChannelId: update.channelId },
    });
    if (!channel) return;

    const state = update.state ?? 'unknown';
    const status =
      state === 'active' ? 'CONNECTED' : ['init', 'qr', 'waitForPassword', 'qridle'].includes(state) ? 'DISCONNECTED' : 'ERROR';

    const updated = await this.prisma.channel.update({
      where: { id: channel.id },
      data: { status, statusMessage: state },
    });
    this.realtime.emitToInbox('channel.updated', updated);
  }

  private mapChannelType(chatType?: string): 'WHATSAPP' | 'INSTAGRAM' | 'TELEGRAM' | null {
    if (chatType === 'whatsapp' || chatType === 'whatsgroup') return 'WHATSAPP';
    if (chatType === 'instagram') return 'INSTAGRAM';
    if (chatType === 'telegram' || chatType === 'telegroup') return 'TELEGRAM';
    return null;
  }

  private mapType(type?: string): MessageType {
    if (type === 'image') return MessageType.IMAGE;
    if (type === 'video') return MessageType.VIDEO;
    if (type === 'audio') return MessageType.AUDIO;
    if (type === 'document' || type === 'vcard') return MessageType.DOCUMENT;
    if (type === 'geo') return MessageType.LOCATION;
    if (type === 'sticker') return MessageType.STICKER;
    if (type === 'unsupported' || type === 'missing_call' || type === 'unknown') return MessageType.SYSTEM;
    return MessageType.TEXT;
  }

  private mapMessageStatus(status: string | undefined, fallback: 'SENT' | 'DELIVERED'): MessageStatus {
    if (status === 'read') return MessageStatus.READ;
    if (status === 'delivered') return MessageStatus.DELIVERED;
    if (status === 'sent' || status === 'accepted') return MessageStatus.SENT;
    if (status === 'error' || status === 'failed') return MessageStatus.FAILED;
    return fallback === 'DELIVERED' ? MessageStatus.DELIVERED : MessageStatus.SENT;
  }

  private async matchUserId(authorId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: authorId },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  private digits(value?: string | null): string {
    if (!value) return '';
    const digits = value.replace(/\D/g, '');
    return digits.length >= 5 ? digits : '';
  }
}
