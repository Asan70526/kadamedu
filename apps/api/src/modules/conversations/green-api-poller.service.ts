import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  ChannelStatus,
  ChannelType,
  ConversationStatus,
  LeadSource,
  LeadStatus,
  MessageDirection,
  MessageStatus,
  MessageType,
} from '@prisma/client';
import { AiMode, normalizePhone } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { GreenApiService } from '../channels/green-api.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

@Injectable()
export class GreenApiPollerService {
  private readonly logger = new Logger(GreenApiPollerService.name);
  private busy = false;

  constructor(
    private readonly greenApi: GreenApiService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly events: EventEmitter2,
  ) {}

  @Interval(3_000)
  async poll(): Promise<void> {
    if (this.busy || !this.greenApi.isConfigured()) return;
    this.busy = true;
    try {
      for (let i = 0; i < 10; i += 1) {
        const note = await this.greenApi.receiveNotification(5);
        if (!note) break;
        try {
          await this.handleBody(note.body);
        } catch (error) {
          this.logger.warn(
            `Green-API notification failed: ${error instanceof Error ? error.message : error}`,
          );
        }
        await this.greenApi.deleteNotification(note.receiptId);
      }
    } catch (error) {
      this.logger.debug(
        `Green-API poll: ${error instanceof Error ? error.message : 'error'}`,
      );
    } finally {
      this.busy = false;
    }
  }

  private async handleBody(body: Record<string, unknown>): Promise<void> {
    const typeWebhook = String(body.typeWebhook ?? '');
    if (typeWebhook !== 'incomingMessageReceived' && typeWebhook !== 'outgoingMessageReceived') {
      return;
    }

    const idMessage = String(body.idMessage ?? '');
    const senderData = (body.senderData ?? {}) as Record<string, string>;
    const messageData = (body.messageData ?? {}) as Record<string, unknown>;
    const chatId = String(senderData.chatId ?? '');
    if (!idMessage || !chatId) return;

    const isEcho = typeWebhook === 'outgoingMessageReceived';
    const text = this.extractText(messageData);
    const channel = await this.ensureChannel();
    const client = await this.ensureClient(chatId, senderData);
    const lead = await this.ensureLead(client.id, client.managerId, client);

    const settings = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    const defaultMode = (settings?.defaultMode ?? 'SUGGEST') as AiMode;

    let conversation = await this.prisma.conversation.findUnique({
      where: { channelId_externalChatId: { channelId: channel.id, externalChatId: chatId } },
    });

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          channelId: channel.id,
          externalChatId: chatId,
          clientId: client.id,
          leadId: lead?.id ?? null,
          status: ConversationStatus.OPEN,
          aiMode: defaultMode,
          aiEnabled: defaultMode !== 'MANUAL',
          subject: senderData.senderName || senderData.senderContactName || null,
          lastMessageAt: new Date(),
          lastInboundAt: isEcho ? null : new Date(),
        },
      });
      this.realtime.emitToInbox('conversation.created', conversation);
    } else {
      conversation = await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          clientId: conversation.clientId ?? client.id,
          leadId: conversation.leadId ?? lead?.id ?? null,
          lastMessageAt: new Date(),
          ...(isEcho ? {} : { lastInboundAt: new Date(), unreadCount: { increment: 1 } }),
        },
      });
    }

    const existing = await this.prisma.message.findUnique({
      where: { channelId_externalId: { channelId: channel.id, externalId: idMessage } },
    });
    if (existing) return;

    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        channelId: channel.id,
        externalId: idMessage,
        direction: isEcho ? MessageDirection.OUTBOUND : MessageDirection.INBOUND,
        type: MessageType.TEXT,
        text: text || '[без текста]',
        status: MessageStatus.DELIVERED,
        sentAt: new Date(),
      },
      include: { senderUser: { select: { id: true, name: true } } },
    });

    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: new Date() },
    });

    this.realtime.emitToConversation(conversation.id, 'message.new', message);
    this.realtime.emitToInbox('conversation.updated', { id: conversation.id });
    if (!isEcho && text) {
      this.events.emit('message.inbound', {
        conversationId: conversation.id,
        messageId: message.id,
        text,
      });
    }
  }

  private extractText(messageData: Record<string, unknown>): string {
    const type = String(messageData.typeMessage ?? '');
    if (type === 'textMessage') {
      const data = (messageData.textMessageData ?? {}) as { textMessage?: string };
      return data.textMessage?.trim() || '';
    }
    if (type === 'extendedTextMessage') {
      const data = (messageData.extendedTextMessageData ?? {}) as { text?: string };
      return data.text?.trim() || '';
    }
    if (type === 'quotedMessage') {
      const data = (messageData.extendedTextMessageData ?? {}) as { text?: string };
      return data.text?.trim() || '';
    }
    return type ? `[${type}]` : '';
  }

  private async ensureChannel() {
    const creds = this.greenApi.credentials!;
    const externalChannelId = creds.idInstance;
    const existing = await this.prisma.channel.findFirst({
      where: { provider: 'green-api', externalChannelId },
    });
    if (existing) {
      return this.prisma.channel.update({
        where: { id: existing.id },
        data: {
          status: ChannelStatus.CONNECTED,
          statusMessage: 'authorized',
          isActive: true,
          name: existing.name || `WhatsApp · ${creds.idInstance.slice(-6)}`,
        },
      });
    }
    return this.prisma.channel.create({
      data: {
        type: ChannelType.WHATSAPP,
        name: `WhatsApp · ${creds.idInstance.slice(-6)}`,
        provider: 'green-api',
        externalChannelId,
        status: ChannelStatus.CONNECTED,
        statusMessage: 'authorized',
        isActive: true,
      },
    });
  }

  private async ensureClient(chatId: string, senderData: Record<string, string>) {
    const digits = chatId.replace(/@c\.us$/i, '').replace(/\D/g, '');
    const phoneNormalized = digits ? normalizePhone(digits) : `wa:${chatId}`;
    const displayPhone = digits ? `+${digits}` : chatId;
    const parentName =
      senderData.senderContactName?.trim() ||
      senderData.senderName?.trim() ||
      displayPhone;

    const existing = await this.prisma.client.findUnique({ where: { phoneNormalized } });
    if (existing) {
      return this.prisma.client.update({
        where: { id: existing.id },
        data: { lastContactAt: new Date() },
        select: { id: true, managerId: true, parentName: true, phone: true },
      });
    }

    return this.prisma.client.create({
      data: {
        parentName,
        phone: displayPhone,
        phoneNormalized,
        source: LeadSource.WHATSAPP,
        language: 'RU',
        consentAt: new Date(),
        lastContactAt: new Date(),
      },
      select: { id: true, managerId: true, parentName: true, phone: true },
    });
  }

  private async ensureLead(
    clientId: string,
    managerId: string | null,
    client: { parentName: string; phone: string },
  ) {
    const open = await this.prisma.lead.findFirst({
      where: {
        clientId,
        status: { notIn: [LeadStatus.ENROLLED, LeadStatus.REJECTED] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (open) return open;

    const branch = await this.prisma.branch.findFirst({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    const course = await this.prisma.course.findFirst({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    if (!branch || !course) return null;

    return this.prisma.lead.create({
      data: {
        clientId,
        branchId: branch.id,
        courseId: course.id,
        managerId,
        parentName: client.parentName,
        phone: client.phone,
        childName: '—',
        source: LeadSource.WHATSAPP,
        status: LeadStatus.NEW,
        comment: 'Лид из WhatsApp (Green-API)',
      },
    });
  }
}
