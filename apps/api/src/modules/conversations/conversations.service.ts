import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AiMode,
  ConversationStatus,
  MessageDirection,
  MessageStatus,
  MessageType,
  Prisma,
  Role,
} from '@prisma/client';
import { z } from 'zod';
import { canViewAllRecords, type SendMessageInput } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AutomationService } from '../automation/automation.service';
import { ChannelsService } from '../channels/channels.service';
import { MessagingService } from '../integrations/messaging/messaging.service';
import { conversationScope } from '../../common/utils/scope';
import { paginationParams, toPaginated } from '../../common/utils/pagination';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

const CONVERSATION_INCLUDE = {
  channel: { select: { id: true, type: true, name: true, status: true, provider: true } },
  client: {
    select: {
      id: true,
      parentName: true,
      phone: true,
      language: true,
      tags: true,
      avatarUrl: true,
      lastSeenAt: true,
      branch: { select: { id: true, name: true } },
    },
  },
  lead: { select: { id: true, number: true, status: true, course: { select: { id: true, title: true } } } },
  assignedUser: { select: { id: true, name: true, avatarUrl: true } },
  messages: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      text: true,
      direction: true,
      type: true,
      status: true,
      isInternalNote: true,
      createdAt: true,
      aiGenerated: true,
    },
  },
  _count: { select: { messages: true, suggestions: true } },
} satisfies Prisma.ConversationInclude;

export const conversationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  status: z.enum(['OPEN', 'PENDING', 'CLOSED']).optional(),
  channelId: z.string().trim().max(40).optional(),
  channelType: z.enum(['WHATSAPP', 'TELEGRAM', 'INSTAGRAM']).optional(),
  assignedUserId: z.string().trim().max(40).optional(),
  unreadOnly: z.coerce.boolean().optional(),
  search: z.string().trim().max(200).optional(),
});

export const messagePageQuerySchema = z.object({
  before: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const conversationAiModeSchema = z.object({
  aiMode: z.enum(['AUTO', 'SUGGEST', 'MANUAL']),
  aiEnabled: z.boolean().optional(),
});

export const conversationAssigneeSchema = z.object({
  userId: z.string().trim().min(1).nullable(),
});

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly channels: ChannelsService,
    private readonly realtime: RealtimeGateway,
    private readonly audit: AuditService,
    private readonly automation: AutomationService,
    private readonly events: EventEmitter2,
  ) {}

  async list(user: AuthUser, query: z.infer<typeof conversationListQuerySchema>) {
    const where: Prisma.ConversationWhereInput = {
      AND: [
        conversationScope(user),
        query.status ? { status: query.status as ConversationStatus } : {},
        query.channelId ? { channelId: query.channelId } : {},
        query.channelType ? { channel: { type: query.channelType } } : {},
        query.assignedUserId ? { assignedUserId: query.assignedUserId } : {},
        query.unreadOnly ? { unreadCount: { gt: 0 } } : {},
        query.search
          ? {
              OR: [
                { client: { parentName: { contains: query.search, mode: 'insensitive' } } },
                { client: { phone: { contains: query.search } } },
                { subject: { contains: query.search, mode: 'insensitive' } },
                { messages: { some: { text: { contains: query.search, mode: 'insensitive' } } } },
              ],
            }
          : {},
      ],
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.conversation.findMany({
        where,
        include: CONVERSATION_INCLUDE,
        orderBy: [{ lastMessageAt: 'desc' }],
        ...paginationParams(query.page, query.pageSize),
      }),
      this.prisma.conversation.count({ where }),
    ]);

    const mapped = items.map((row) => {
      const last = row.messages[0];
      return {
        ...row,
        lastMessagePreview: last?.text?.trim() || (last?.isInternalNote ? 'Заметка' : null),
        lastMessageAt: row.lastMessageAt,
        client: row.client
          ? {
              ...row.client,
              online: this.messaging.isClientOnline(row.client.id),
            }
          : null,
      };
    });

    return toPaginated(mapped, total, query.page, query.pageSize);
  }

  async stats(user: AuthUser) {
    const scope = conversationScope(user);
    const [open, pending, unread, unassigned] = await this.prisma.$transaction([
      this.prisma.conversation.count({ where: { AND: [scope, { status: 'OPEN' }] } }),
      this.prisma.conversation.count({ where: { AND: [scope, { status: 'PENDING' }] } }),
      this.prisma.conversation.count({ where: { AND: [scope, { unreadCount: { gt: 0 } }] } }),
      this.prisma.conversation.count({ where: { AND: [scope, { assignedUserId: null, status: 'OPEN' }] } }),
    ]);
    return { open, pending, unread, unassigned };
  }

  async get(user: AuthUser, id: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id },
      include: {
        ...CONVERSATION_INCLUDE,
        client: {
          select: {
            id: true,
            parentName: true,
            phone: true,
            email: true,
            language: true,
            tags: true,
            notes: true,
            avatarUrl: true,
            lastSeenAt: true,
            children: { select: { id: true, name: true, age: true } },
            branch: { select: { id: true, name: true } },
          },
        },
        suggestions: {
          where: { status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
      },
    });

    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, conversation);

    // Refresh avatar / last-seen from messenger in background (non-blocking).
    void this.messaging.refreshConversationProfile(id).catch(() => undefined);

    const messages = await this.prisma.message.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { senderUser: { select: { id: true, name: true } } },
    });

    return {
      ...conversation,
      client: conversation.client
        ? {
            ...conversation.client,
            online: this.messaging.isClientOnline(conversation.client.id),
          }
        : null,
      messages: messages.reverse(),
      hasMoreMessages: messages.length === 50,
    };
  }

  async messages(user: AuthUser, id: string, query: z.infer<typeof messagePageQuerySchema>) {
    await this.assertConversation(user, id);

    const where: Prisma.MessageWhereInput = { conversationId: id };
    const items = await this.prisma.message.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.limit + 1,
      ...(query.before ? { cursor: { id: query.before }, skip: 1 } : {}),
      include: { senderUser: { select: { id: true, name: true } } },
    });

    const hasMore = items.length > query.limit;
    const sliced = items.slice(0, query.limit);
    return { items: sliced.reverse(), hasMore };
  }

  async markRead(user: AuthUser, id: string) {
    await this.assertConversation(user, id);
    await this.prisma.conversation.update({ where: { id }, data: { unreadCount: 0 } });
    return { ok: true };
  }

  async send(
    user: AuthUser,
    id: string,
    input: SendMessageInput,
    meta: RequestMeta,
  ) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id },
      include: { channel: true, client: { select: { language: true } } },
    });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, conversation);

    const attachments = (input.attachments ?? []).map((attachment) => ({
      url: attachment.url,
      name: attachment.name ?? '',
      mimeType: attachment.mimeType ?? '',
      size: attachment.size ?? 0,
    }));

    if (input.isInternalNote) {
      const note = await this.prisma.message.create({
        data: {
          conversationId: id,
          channelId: conversation.channelId,
          direction: MessageDirection.OUTBOUND,
          type: attachments.length > 0 ? MessageType.DOCUMENT : MessageType.TEXT,
          text: input.text ?? '',
          attachments: attachments.length > 0 ? attachments : undefined,
          status: MessageStatus.SENT,
          isInternalNote: true,
          senderUserId: user.id,
          sentAt: new Date(),
        },
        include: { senderUser: { select: { id: true, name: true } } },
      });

      await this.touchConversation(id);
      this.realtime.emitToConversation(id, 'message.new', note);
      await this.audit.log({
        type: 'CONVERSATION_NOTE_ADDED',
        entity: 'Conversation',
        entityId: id,
        actorId: user.id,
        conversationId: id,
        clientId: conversation.clientId,
        message: 'Добавлена внутренняя заметка',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return { messages: [note] };
    }

    if (!conversation.channel.isActive) {
      throw new BadRequestException('Канал отключён. Включите его в разделе «Каналы».');
    }

    const provider = conversation.channel.provider;
    if (!['baileys', 'gramjs', 'meta'].includes(provider)) {
      throw new BadRequestException(
        'Канал устарел (Green-API/Wazzup). Подключите мессенджер заново в «Интеграции» по QR/OAuth.',
      );
    }

    const parts: Array<{ text?: string; contentUri?: string; attachment?: (typeof attachments)[number] }> = [];
    if (input.text?.trim()) parts.push({ text: input.text.trim() });
    for (const attachment of attachments) {
      parts.push({ contentUri: attachment.url, attachment });
    }
    if (parts.length === 0) throw new BadRequestException('Введите текст или прикрепите файл');

    const created = [];
    for (const part of parts) {
      const message = await this.prisma.message.create({
        data: {
          conversationId: id,
          channelId: conversation.channelId,
          direction: MessageDirection.OUTBOUND,
          type: part.attachment
            ? this.messageTypeFromMime(part.attachment.mimeType)
            : MessageType.TEXT,
          text: part.text ?? '',
          attachments: part.attachment ? [part.attachment] : undefined,
          status: MessageStatus.PENDING,
          senderUserId: user.id,
        },
      });

      try {
        const result = await this.messaging.sendViaChannel({
          channelId: conversation.channelId,
          externalChatId: conversation.externalChatId,
          text: part.text,
          mediaUrl: part.contentUri,
          mimeType: part.attachment?.mimeType,
          fileName: part.attachment?.name,
        });

        const updated = await this.prisma.message.update({
          where: { id: message.id },
          data: {
            externalId: result.externalId,
            status: MessageStatus.SENT,
            sentAt: new Date(),
          },
          include: { senderUser: { select: { id: true, name: true } } },
        });
        created.push(updated);
        this.realtime.emitToConversation(id, 'message.new', updated);
      } catch (error) {
        const reason = this.sendReason(error);
        const failed = await this.prisma.message.update({
          where: { id: message.id },
          data: { status: MessageStatus.FAILED, error: reason },
          include: { senderUser: { select: { id: true, name: true } } },
        });
        created.push(failed);
        this.realtime.emitToConversation(id, 'message.new', failed);

        await this.touchConversation(id);
        throw new BadGatewayException(`Сообщение не отправлено: ${reason}`);
      }
    }

    await this.touchConversation(id);

    const takeoverEnabled = await this.automation.isEnabled('MANAGER_TAKEOVER_DISABLES_AI');
    if (takeoverEnabled && conversation.aiEnabled) {
      await this.prisma.conversation.update({
        where: { id },
        data: { aiEnabled: false, aiMode: AiMode.MANUAL },
      });
      this.realtime.emitToConversation(id, 'conversation.ai_disabled', { conversationId: id });
    }

    await this.audit.log({
      type: 'MESSAGE_SENT',
      entity: 'Conversation',
      entityId: id,
      actorId: user.id,
      conversationId: id,
      clientId: conversation.clientId,
      message: `Отправлено сообщений: ${created.length}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return { messages: created };
  }

  /** Sends a message generated by the AI assistant. No human sender is recorded. */
  async sendAi(conversationId: string, text: string): Promise<{ id: string; conversationId: string }> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { channel: true },
    });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    if (!['baileys', 'gramjs', 'meta'].includes(conversation.channel.provider)) {
      throw new BadRequestException('Канал не подключён через собственную интеграцию');
    }

    const message = await this.prisma.message.create({
      data: {
        conversationId,
        channelId: conversation.channelId,
        direction: MessageDirection.OUTBOUND,
        type: MessageType.TEXT,
        text,
        status: MessageStatus.PENDING,
        aiGenerated: true,
      },
    });

    try {
      const result = await this.messaging.sendViaChannel({
        channelId: conversation.channelId,
        externalChatId: conversation.externalChatId,
        text,
      });
      const updated = await this.prisma.message.update({
        where: { id: message.id },
        data: { externalId: result.externalId, status: MessageStatus.SENT, sentAt: new Date() },
        include: { senderUser: { select: { id: true, name: true } } },
      });
      await this.touchConversation(conversationId);
      this.realtime.emitToConversation(conversationId, 'message.new', updated);
      return { id: updated.id, conversationId };
    } catch (error) {
      const reason = this.sendReason(error);
      await this.prisma.message.update({
        where: { id: message.id },
        data: { status: MessageStatus.FAILED, error: reason },
      });
      throw new BadGatewayException(`ИИ-сообщение не отправлено: ${reason}`);
    }
  }

  async assign(user: AuthUser, id: string, assigneeId: string | null, meta: RequestMeta) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, conversation);

    if (assigneeId) {
      const assignee = await this.prisma.user.findFirst({
        where: { id: assigneeId, isActive: true, role: { in: [Role.ADMIN, Role.MANAGER, Role.SUPERVISOR] } },
        select: { id: true },
      });
      if (!assignee) throw new BadRequestException('Сотрудник не найден');
    }

    const updated = await this.prisma.conversation.update({
      where: { id },
      data: { assignedUserId: assigneeId, ...(assigneeId ? { status: ConversationStatus.OPEN } : {}) },
      include: CONVERSATION_INCLUDE,
    });

    if (assigneeId) {
      await this.prisma.notification.create({
        data: {
          userId: assigneeId,
          type: 'CONVERSATION_ASSIGNED',
          title: 'Вам передан диалог',
          body: updated.client?.parentName ?? updated.subject ?? '',
          entity: 'Conversation',
          entityId: id,
        },
      });
      this.realtime.emitToUser(assigneeId, 'notification.new', {
        type: 'CONVERSATION_ASSIGNED',
        conversationId: id,
      });
    }

    await this.audit.log({
      type: 'CONVERSATION_ASSIGNED',
      entity: 'Conversation',
      entityId: id,
      actorId: user.id,
      conversationId: id,
      clientId: conversation.clientId,
      message: assigneeId ? 'Диалог назначен сотруднику' : 'Назначение снято',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToConversation(id, 'conversation.updated', updated);
    return updated;
  }

  /** Manager explicitly takes the dialog: assigns to self and disables AI. */
  async takeover(user: AuthUser, id: string, meta: RequestMeta) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, conversation);

    const updated = await this.prisma.conversation.update({
      where: { id },
      data: { assignedUserId: user.id, aiEnabled: false, aiMode: AiMode.MANUAL },
      include: CONVERSATION_INCLUDE,
    });

    await this.audit.log({
      type: 'CONVERSATION_TAKEOVER',
      entity: 'Conversation',
      entityId: id,
      actorId: user.id,
      conversationId: id,
      clientId: conversation.clientId,
      message: 'Менеджер принял диалог, ИИ отключён',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToConversation(id, 'conversation.takeover', updated);
    return updated;
  }

  async setAiMode(
    user: AuthUser,
    id: string,
    input: z.infer<typeof conversationAiModeSchema>,
    meta: RequestMeta,
  ) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, conversation);

    const updated = await this.prisma.conversation.update({
      where: { id },
      data: {
        aiMode: input.aiMode as AiMode,
        ...(input.aiEnabled !== undefined ? { aiEnabled: input.aiEnabled } : {}),
      },
      include: CONVERSATION_INCLUDE,
    });

    await this.audit.log({
      type: 'CONVERSATION_AI_MODE',
      entity: 'Conversation',
      entityId: id,
      actorId: user.id,
      conversationId: id,
      clientId: conversation.clientId,
      message: `Режим ИИ: ${input.aiMode}${input.aiEnabled === false ? ', ИИ выключен' : ''}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToConversation(id, 'conversation.updated', updated);
    return updated;
  }

  async setStatus(
    user: AuthUser,
    id: string,
    status: ConversationStatus,
    meta: RequestMeta,
  ) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, conversation);

    const updated = await this.prisma.conversation.update({
      where: { id },
      data: {
        status,
        closedAt: status === ConversationStatus.CLOSED ? new Date() : null,
      },
      include: CONVERSATION_INCLUDE,
    });

    await this.audit.log({
      type: 'CONVERSATION_STATUS_CHANGED',
      entity: 'Conversation',
      entityId: id,
      actorId: user.id,
      conversationId: id,
      clientId: conversation.clientId,
      message: `Статус диалога: ${status}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToConversation(id, 'conversation.updated', updated);
    return updated;
  }

  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, conversation);

    await this.prisma.conversation.delete({ where: { id } });

    await this.audit.log({
      type: 'CONVERSATION_DELETED',
      entity: 'Conversation',
      entityId: id,
      actorId: user.id,
      conversationId: id,
      clientId: conversation.clientId,
      message: 'Диалог удалён из CRM',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToInbox('conversation.deleted', { id });
    return { ok: true, id };
  }

  async assignableUsers() {
    return this.prisma.user.findMany({
      where: { isActive: true },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, role: true, avatarUrl: true, branch: { select: { name: true } } },
    });
  }

  async assertConversation(user: AuthUser, id: string): Promise<void> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id },
      select: { assignedUserId: true },
    });
    if (!conversation) throw new NotFoundException('Диалог не найден');
    this.assertAccess(user, { assignedUserId: conversation.assignedUserId });
  }

  private assertAccess(user: AuthUser, conversation: { assignedUserId: string | null }) {
    if (canViewAllRecords(user.role)) return;
    if (conversation.assignedUserId && conversation.assignedUserId !== user.id) {
      throw new ForbiddenException('Диалог закреплён за другим сотрудником');
    }
  }

  private async touchConversation(id: string) {
    await this.prisma.conversation.update({
      where: { id },
      data: { lastMessageAt: new Date() },
    });
  }

  private messageTypeFromMime(mime: string): MessageType {
    if (mime.startsWith('image/')) return MessageType.IMAGE;
    if (mime.startsWith('video/')) return MessageType.VIDEO;
    if (mime.startsWith('audio/')) return MessageType.AUDIO;
    return MessageType.DOCUMENT;
  }

  private sendReason(error: unknown): string {
    if (error instanceof BadGatewayException || error instanceof BadRequestException || error instanceof ServiceUnavailableException) {
      const response = error.getResponse();
      if (typeof response === 'string') return response;
      if (response && typeof response === 'object' && 'message' in response) {
        const message = (response as { message?: string | string[] }).message;
        if (Array.isArray(message)) return message.join('; ');
        if (typeof message === 'string') return message;
      }
    }
    return error instanceof Error ? error.message : 'неизвестная ошибка';
  }
}
