import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { AiMode, Prisma, SuggestionStatus } from '@prisma/client';
import type { z } from 'zod';
import {
  type AiSettingsInput,
  type KnowledgeEntryInput,
} from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AutomationService } from '../automation/automation.service';
import { ConversationsService } from '../conversations/conversations.service';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

interface InboundEvent {
  conversationId: string;
  messageId: string;
  text: string;
  language: 'RU' | 'KK';
}

const STOP_WORDS = new Set([
  'что', 'как', 'где', 'когда', 'для', 'или', 'это', 'вас', 'ваш', 'мне', 'можно',
  'есть', 'про', 'при', 'над', 'под', 'без', 'для', 'the', 'and', 'you', 'your',
  'калай', 'қандай', 'қайда', 'үшін', 'мен', 'бар', 'жоқ', 'сіз',
]);

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly automation: AutomationService,
    private readonly conversations: ConversationsService,
    private readonly events: EventEmitter2,
  ) {}

  // -------------------------------------------------------------------------
  // Settings & status
  // -------------------------------------------------------------------------

  async settings() {
    const settings = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    if (settings) return settings;
    return this.prisma.aISettings.create({
      data: {
        id: 'singleton',
        provider: 'openai',
        model: '',
        baseUrl: '',
        systemPromptRu:
          'Ты — вежливый администратор образовательного центра KADAMEDU. Отвечай только фактами из базы знаний. Если данных нет — верни [[HANDOFF]].',
        systemPromptKk:
          'Сен — KADAMEDU білім беру орталығының сыпайы әкімшісісің. Тек білім қорындағы деректерді пайдалан. Дерек болмаса — [[HANDOFF]] қайтар.',
      },
    });
  }

  async status() {
    const settings = await this.settings();
    const key = this.config.get<string>('AI_API_KEY', '').trim();
    const baseUrl = this.baseUrl(settings.baseUrl);
    const model = this.model(settings.model);

    let reason = 'Готов к работе';
    if (!key) reason = 'AI_API_KEY не задан в окружении API';
    else if (!settings.enabled) reason = 'ИИ отключён в настройках';
    else if (!baseUrl) reason = 'Не задан адрес API (base URL)';
    else if (!model) reason = 'Не задана модель';

    return {
      configured: Boolean(key && baseUrl && model),
      enabled: Boolean(settings.enabled),
      ready: Boolean(key && baseUrl && model && settings.enabled),
      provider: settings.provider,
      model: model || null,
      baseUrl: baseUrl || null,
      defaultMode: settings.defaultMode,
      reason,
      maxAutoMessages: settings.maxAutoMessages,
      workingHours: `${settings.workingHoursStart}–${settings.workingHoursEnd}`,
    };
  }

  async updateSettings(input: AiSettingsInput, actor: AuthUser, meta: RequestMeta) {
    if (input.baseUrl && !/^https?:\/\//i.test(input.baseUrl)) {
      throw new BadRequestException('Адрес API должен начинаться с http:// или https://');
    }

    const settings = await this.prisma.aISettings.upsert({
      where: { id: 'singleton' },
      update: {
        enabled: input.enabled,
        provider: input.provider,
        baseUrl: input.baseUrl,
        model: input.model,
        temperature: input.temperature,
        systemPromptRu: input.systemPromptRu,
        systemPromptKk: input.systemPromptKk,
        defaultMode: input.defaultMode,
        ...(input.workingHoursStart ? { workingHoursStart: input.workingHoursStart } : {}),
        ...(input.workingHoursEnd ? { workingHoursEnd: input.workingHoursEnd } : {}),
        handoffKeywords: input.handoffKeywords,
        maxAutoMessages: input.maxAutoMessages,
      },
      create: {
        id: 'singleton',
        enabled: input.enabled,
        provider: input.provider,
        baseUrl: input.baseUrl,
        model: input.model,
        temperature: input.temperature,
        systemPromptRu: input.systemPromptRu,
        systemPromptKk: input.systemPromptKk,
        defaultMode: input.defaultMode,
        workingHoursStart: input.workingHoursStart ?? '09:00',
        workingHoursEnd: input.workingHoursEnd ?? '20:00',
        handoffKeywords: input.handoffKeywords,
        maxAutoMessages: input.maxAutoMessages,
      },
    });

    await this.audit.log({
      type: 'AI_SETTINGS_UPDATED',
      entity: 'AISettings',
      entityId: 'singleton',
      actorId: actor.id,
      message: `Настройки ИИ обновлены (${settings.enabled ? 'включён' : 'отключён'})`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return settings;
  }

  // -------------------------------------------------------------------------
  // Knowledge base
  // -------------------------------------------------------------------------

  listKnowledge(query: { search?: string; language?: 'RU' | 'KK'; category?: string }) {
    return this.prisma.knowledgeBaseEntry.findMany({
      where: {
        ...(query.language ? { language: query.language } : {}),
        ...(query.category ? { category: query.category } : {}),
        ...(query.search
          ? {
              OR: [
                { question: { contains: query.search, mode: 'insensitive' } },
                { answer: { contains: query.search, mode: 'insensitive' } },
                { category: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }],
      include: {
        course: { select: { id: true, title: true } },
        branch: { select: { id: true, name: true } },
      },
      take: 500,
    });
  }

  async createKnowledge(input: KnowledgeEntryInput, actor: AuthUser, meta: RequestMeta) {
    await this.assertKnowledgeLinks(input.courseId, input.branchId);
    const entry = await this.prisma.knowledgeBaseEntry.create({
      data: {
        category: input.category,
        question: input.question,
        answer: input.answer,
        language: input.language,
        courseId: input.courseId ?? null,
        branchId: input.branchId ?? null,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
        updatedById: actor.id,
      },
    });
    await this.audit.log({
      type: 'KNOWLEDGE_CREATED',
      entity: 'KnowledgeBaseEntry',
      entityId: entry.id,
      actorId: actor.id,
      message: `Добавлена запись базы знаний: ${entry.question}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return entry;
  }

  async updateKnowledge(
    id: string,
    input: Partial<KnowledgeEntryInput>,
    actor: AuthUser,
    meta: RequestMeta,
  ) {
    const current = await this.prisma.knowledgeBaseEntry.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Запись базы знаний не найдена');
    await this.assertKnowledgeLinks(input.courseId, input.branchId);

    const entry = await this.prisma.knowledgeBaseEntry.update({
      where: { id },
      data: {
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.question !== undefined ? { question: input.question } : {}),
        ...(input.answer !== undefined ? { answer: input.answer } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.courseId !== undefined ? { courseId: input.courseId } : {}),
        ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        updatedById: actor.id,
      },
    });
    await this.audit.log({
      type: 'KNOWLEDGE_UPDATED',
      entity: 'KnowledgeBaseEntry',
      entityId: id,
      actorId: actor.id,
      message: `Обновлена запись базы знаний: ${entry.question}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return entry;
  }

  async deleteKnowledge(id: string, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.knowledgeBaseEntry.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Запись базы знаний не найдена');
    await this.prisma.knowledgeBaseEntry.delete({ where: { id } });
    await this.audit.log({
      type: 'KNOWLEDGE_DELETED',
      entity: 'KnowledgeBaseEntry',
      entityId: id,
      actorId: actor.id,
      message: `Удалена запись базы знаний: ${current.question}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Suggestions
  // -------------------------------------------------------------------------

  async listSuggestions(query: {
    status?: SuggestionStatus;
    conversationId?: string;
    limit: number;
  }) {
    return this.prisma.aISuggestion.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.conversationId ? { conversationId: query.conversationId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      include: {
        conversation: {
          select: {
            id: true,
            channel: { select: { type: true, name: true } },
            client: { select: { id: true, parentName: true, phone: true } },
          },
        },
        reviewedBy: { select: { id: true, name: true } },
      },
    });
  }

  async generateSuggestion(user: AuthUser, conversationId: string): Promise<unknown> {
    const context = await this.buildContext(conversationId);
    if (!context) throw new BadRequestException('В диалоге ещё нет входящего сообщения');
    if (!context.ready) {
      throw new ServiceUnavailableException(context.reason ?? 'ИИ не настроен');
    }

    const text = await this.askModel(context, true);
    if (!text) throw new BadGatewayException('Модель не вернула ответ');

    const suggestion = await this.prisma.aISuggestion.create({
      data: {
        conversationId,
        sourceMessageId: context.sourceMessageId,
        proposedText: text,
        language: context.language,
        model: context.model,
        confidence: 0.8,
      },
    });

    await this.audit.log({
      type: 'AI_SUGGESTION_CREATED',
      entity: 'AISuggestion',
      entityId: suggestion.id,
      actorId: user.id,
      conversationId,
      message: 'ИИ подготовил ответ',
    });

    this.realtime.emitToConversation(conversationId, 'ai.suggestion', suggestion);
    return suggestion;
  }

  async approveSuggestion(
    user: AuthUser,
    id: string,
    text: string | undefined,
    meta: RequestMeta,
  ) {
    const suggestion = await this.prisma.aISuggestion.findUnique({
      where: { id },
      include: { conversation: { select: { id: true, clientId: true } } },
    });
    if (!suggestion) throw new NotFoundException('Предложение не найдено');
    if (suggestion.status !== SuggestionStatus.PENDING) {
      throw new BadRequestException('Предложение уже обработано');
    }

    const finalText = (text ?? suggestion.proposedText).trim();
    if (!finalText) throw new BadRequestException('Ответ пустой');

    await this.conversations.send(
      user,
      suggestion.conversationId,
      { text: finalText },
      meta,
    );

    const updated = await this.prisma.aISuggestion.update({
      where: { id },
      data: {
        status: SuggestionStatus.APPROVED,
        proposedText: finalText,
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    });

    await this.audit.log({
      type: 'AI_SUGGESTION_APPROVED',
      entity: 'AISuggestion',
      entityId: id,
      actorId: user.id,
      conversationId: suggestion.conversationId,
      clientId: suggestion.conversation.clientId,
      message: 'Ответ ИИ отправлен после проверки',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return updated;
  }

  async rejectSuggestion(user: AuthUser, id: string, meta: RequestMeta) {
    const suggestion = await this.prisma.aISuggestion.findUnique({ where: { id } });
    if (!suggestion) throw new NotFoundException('Предложение не найдено');
    if (suggestion.status !== SuggestionStatus.PENDING) {
      throw new BadRequestException('Предложение уже обработано');
    }

    const updated = await this.prisma.aISuggestion.update({
      where: { id },
      data: { status: SuggestionStatus.REJECTED, reviewedById: user.id, reviewedAt: new Date() },
    });

    await this.audit.log({
      type: 'AI_SUGGESTION_REJECTED',
      entity: 'AISuggestion',
      entityId: id,
      actorId: user.id,
      conversationId: suggestion.conversationId,
      message: 'Предложение ИИ отклонено',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return updated;
  }

  // -------------------------------------------------------------------------
  // Automatic processing
  // -------------------------------------------------------------------------

  @OnEvent('message.inbound')
  async handleInbound(payload: InboundEvent): Promise<void> {
    try {
      if (!payload?.conversationId || !payload.text?.trim()) return;

      const conversation = await this.prisma.conversation.findUnique({
        where: { id: payload.conversationId },
        include: { client: { select: { language: true } } },
      });
      if (!conversation || !conversation.aiEnabled || conversation.aiMode === AiMode.MANUAL) {
        return;
      }

      const settings = await this.settings();
      if (!settings.enabled) return;
      if (!(await this.automation.isEnabled('AI_QUALIFY_LEAD'))) return;

      const status = await this.status();
      if (!status.ready) return;

      const lower = payload.text.toLowerCase();
      const keywords = settings.handoffKeywords.map((keyword) => keyword.toLowerCase());
      if (keywords.some((keyword) => keyword.length > 2 && lower.includes(keyword))) {
        await this.handoff(conversation.id, 'Клиент просит менеджера', conversation.clientId);
        return;
      }

      if (conversation.aiMode === AiMode.AUTO) {
        if (!this.isWithinWorkingHours(settings.workingHoursStart, settings.workingHoursEnd)) {
          return;
        }
        const aiCount = await this.prisma.message.count({
          where: { conversationId: conversation.id, aiGenerated: true },
        });
        if (aiCount >= settings.maxAutoMessages) {
          await this.handoff(conversation.id, 'Достигнут лимит автоматических ответов', conversation.clientId);
          return;
        }
      }

      const context = await this.buildContext(conversation.id, payload.language);
      if (!context) return;

      if (!context.hasKnowledge && !context.isGreeting) {
        await this.handoff(conversation.id, 'В базе знаний нет подходящего ответа', conversation.clientId);
        return;
      }

      const answer = await this.askModel(context, false);
      if (!answer || answer.includes('[[HANDOFF]]') || !this.isGrounded(answer, context.knowledgeText)) {
        await this.handoff(conversation.id, 'ИИ не нашёл подтверждённого ответа', conversation.clientId);
        return;
      }

      if (conversation.aiMode === AiMode.AUTO) {
        try {
          await this.conversations.sendAi(conversation.id, answer);
        } catch (error) {
          this.logger.warn(
            `AI auto-send failed for ${conversation.id}: ${error instanceof Error ? error.message : 'unknown'}`,
          );
          await this.handoff(conversation.id, 'Не удалось отправить автоответ', conversation.clientId);
        }
        return;
      }

      const suggestion = await this.prisma.aISuggestion.create({
        data: {
          conversationId: conversation.id,
          sourceMessageId: payload.messageId,
          proposedText: answer,
          language: context.language,
          model: context.model,
          confidence: 0.8,
        },
      });
      this.realtime.emitToConversation(conversation.id, 'ai.suggestion', suggestion);
    } catch (error) {
      this.logger.error(
        `AI inbound processing failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  private async handoff(conversationId: string, reason: string, clientId: string | null) {
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status: 'PENDING' },
    });

    this.realtime.emitToConversation(conversationId, 'ai.handoff', { conversationId, reason });
    this.events.emit('ai.handoff', { conversationId, reason });

    const users = await this.prisma.user.findMany({
      where: { isActive: true, role: { in: ['ADMIN', 'MANAGER'] } },
      select: { id: true },
    });
    if (users.length > 0) {
      await this.prisma.notification
        .createMany({
          data: users.map((user) => ({
            userId: user.id,
            type: 'AI_HANDOFF',
            title: 'ИИ передал диалог менеджеру',
            body: reason,
            entity: 'Conversation',
            entityId: conversationId,
          })),
        })
        .catch(() => undefined);
    }

    await this.audit.log({
      type: 'AI_HANDOFF',
      entity: 'Conversation',
      entityId: conversationId,
      conversationId,
      clientId,
      message: `Передача менеджеру: ${reason}`,
    });
  }

  // -------------------------------------------------------------------------
  // Prompt building & model call
  // -------------------------------------------------------------------------

  private async buildContext(conversationId: string, languageOverride?: 'RU' | 'KK') {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        client: { select: { language: true } },
        lead: { select: { courseId: true, branchId: true } },
        messages: {
          where: { isInternalNote: false, text: { not: '' } },
          orderBy: { createdAt: 'desc' },
          take: 16,
        },
      },
    });
    if (!conversation) throw new NotFoundException('Диалог не найден');

    const inbound = conversation.messages.find((message) => message.direction === 'INBOUND');
    if (!inbound) return null;

    const language = languageOverride ?? conversation.client?.language ?? 'RU';
    const settings = await this.settings();
    const model = this.model(settings.model);
    const baseUrl = this.baseUrl(settings.baseUrl);
    const apiKey = this.config.get<string>('AI_API_KEY', '').trim();

    let reason = '';
    if (!apiKey) reason = 'AI_API_KEY не задан в окружении API';
    else if (!settings.enabled) reason = 'ИИ отключён в настройках';
    else if (!baseUrl) reason = 'Не задан адрес API';
    else if (!model) reason = 'Не задана модель';

    const isGreeting = /^(привет|здравств|салам|сәлем|добрый|hello|hi|доброе)/i.test(
      inbound.text.trim(),
    );

    const entries = await this.prisma.knowledgeBaseEntry.findMany({
      where: {
        isActive: true,
        language,
        AND: [
          { OR: [{ courseId: null }, ...(conversation.lead?.courseId ? [{ courseId: conversation.lead.courseId }] : [])] },
          { OR: [{ branchId: null }, ...(conversation.lead?.branchId ? [{ branchId: conversation.lead.branchId }] : [])] },
        ],
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      take: 60,
    });

    const ranked = this.rankEntries(entries, inbound.text).slice(0, 8);
    const knowledgeText = ranked
      .map(
        (entry) =>
          `[${entry.category}] Вопрос: ${entry.question}\nОтвет: ${entry.answer}`,
      )
      .join('\n\n');

    const systemPrompt =
      language === 'KK'
        ? settings.systemPromptKk || settings.systemPromptRu
        : settings.systemPromptRu;

    const recent = [...conversation.messages].reverse().slice(-12);

    return {
      ready: !reason,
      reason: reason || undefined,
      conversationId,
      sourceMessageId: inbound.id,
      language,
      model,
      baseUrl,
      apiKey,
      temperature: settings.temperature,
      isGreeting,
      hasKnowledge: ranked.length > 0,
      knowledgeText,
      systemPrompt,
      messages: recent.map((message) => ({
        role: message.direction === 'INBOUND' ? ('user' as const) : ('assistant' as const),
        content: message.text,
      })),
      userText: inbound.text,
    };
  }

  private async askModel(
    context: NonNullable<Awaited<ReturnType<AiService['buildContext']>>>,
    manual: boolean,
  ): Promise<string | null> {
    if (!context.ready) {
      if (manual) throw new ServiceUnavailableException(context.reason ?? 'ИИ не настроен');
      return null;
    }

    const system = [
      context.systemPrompt,
      context.isGreeting && !context.hasKnowledge
        ? 'Поздоровайся и задай один уточняющий вопрос о возрасте ребёнка и направлении. Не называй цены, адреса и расписание.'
        : '',
      'Используй только факты из блока «БАЗА ЗНАНИЙ». Не придумывай цены, адреса, расписание, скидки, наличие мест.',
      'Если в базе знаний нет точного ответа — верни ровно [[HANDOFF]] и ничего больше.',
      'Отвечай кратко (до 900 символов), без markdown-таблиц.',
      `БАЗА ЗНАНИЙ:\n${context.knowledgeText || '(пусто)'}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const controller = new AbortController();
    const timeoutMs = Number(this.config.get<string>('AI_TIMEOUT_MS', '45000'));
    const timeout = setTimeout(() => controller.abort(), Number.isFinite(timeoutMs) ? timeoutMs : 45_000);

    try {
      const response = await fetch(`${context.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${context.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: context.model,
          temperature: context.temperature,
          max_tokens: 500,
          messages: [
            { role: 'system', content: system },
            ...context.messages,
            { role: 'user', content: context.userText },
          ],
        }),
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => null)) as
        | { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } }
        | null;

      if (!response.ok) {
        const description = payload?.error?.message ?? `HTTP ${response.status}`;
        this.logger.warn(`AI request failed: ${description}`);
        if (manual) throw new BadGatewayException(`Ошибка модели: ${description}`);
        return null;
      }

      const text = payload?.choices?.[0]?.message?.content?.trim() ?? '';
      return text || null;
    } catch (error) {
      if (error instanceof BadGatewayException || error instanceof ServiceUnavailableException) {
        throw error;
      }
      const message =
        error instanceof Error && error.name === 'AbortError'
          ? 'Модель не ответила за отведённое время'
          : error instanceof Error
            ? error.message
            : 'Ошибка соединения с моделью';
      this.logger.warn(`AI request error: ${message}`);
      if (manual) throw new BadGatewayException(message);
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  private rankEntries(
    entries: Array<{ id: string; question: string; answer: string; category: string }>,
    text: string,
  ) {
    const tokens = this.tokens(text);
    return entries
      .map((entry) => {
        const questionTokens = this.tokens(entry.question);
        const answerTokens = this.tokens(entry.answer);
        let score = 0;
        for (const token of tokens) {
          if (questionTokens.has(token)) score += 3;
          else if (answerTokens.has(token)) score += 1;
        }
        return { entry, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.entry);
  }

  private tokens(text: string): Set<string> {
    return new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((word) => word.length >= 3 && !STOP_WORDS.has(word)),
    );
  }

  private isGrounded(answer: string, knowledge: string): boolean {
    if (!knowledge.trim()) return false;
    if (answer.length < 8) return false;
    const allowed = new Set((knowledge.match(/\d{2,}/g) ?? []).map((value) => value.replace(/^0+/, '')));
    const numbers = answer.match(/\d{2,}/g) ?? [];
    return numbers.every((value) => allowed.has(value.replace(/^0+/, '')));
  }

  private isWithinWorkingHours(start: string, end: string): boolean {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Almaty',
    }).formatToParts(now);
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');

    const [startHour, startMinute] = start.split(':').map(Number);
    const [endHour, endMinute] = end.split(':').map(Number);
    const current = hour * 60 + minute;
    const from = (startHour ?? 9) * 60 + (startMinute ?? 0);
    const to = (endHour ?? 20) * 60 + (endMinute ?? 0);
    if (from === to) return true;
    return from < to ? current >= from && current < to : current >= from || current < to;
  }

  private baseUrl(settingsBaseUrl: string): string {
    return (
      settingsBaseUrl.trim() ||
      this.config.get<string>('AI_BASE_URL', '').trim()
    ).replace(/\/+$/, '');
  }

  private model(settingsModel: string): string {
    return settingsModel.trim() || this.config.get<string>('AI_MODEL', '').trim();
  }

  private async assertKnowledgeLinks(courseId?: string | null, branchId?: string | null) {
    if (courseId) {
      const exists = await this.prisma.course.count({ where: { id: courseId } });
      if (!exists) throw new BadRequestException('Направление не найдено');
    }
    if (branchId) {
      const exists = await this.prisma.branch.count({ where: { id: branchId } });
      if (!exists) throw new BadRequestException('Филиал не найден');
    }
  }
}

export type AiSettingsSchema = z.infer<typeof import('@kadamedu/shared').aiSettingsSchema>;
export type { Prisma };
