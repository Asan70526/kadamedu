import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { AiMode, LeadStatus, Prisma, SuggestionStatus } from '@prisma/client';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { z } from 'zod';
import {
  AI_ALLOWED_STATUS_TRANSITIONS,
  LEAD_LOST_REASON_CODES,
  LEAD_PAYMENT_PATHS,
  LEAD_STATUSES,
  type AiSettingsInput,
  type KnowledgeEntryInput,
  type LeadLostReasonCode,
  type LeadPaymentPath,
  type LeadStatus as SharedLeadStatus,
} from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AutomationService } from '../automation/automation.service';
import { ConversationsService } from '../conversations/conversations.service';
import { LeadsService } from '../leads/leads.service';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';
import {
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  DEFAULT_AI_PROVIDER,
  DEFAULT_DAILY_REQUEST_CAP,
  DEFAULT_MAX_AUTO_MESSAGES,
  DEFAULT_SYSTEM_PROMPT_KK,
  DEFAULT_SYSTEM_PROMPT_RU,
} from './ai-defaults';
import { canAiTransition, inferPaymentPathFromStatus } from './ai-manager.util';

function canTransitionSafe(from: SharedLeadStatus, to: SharedLeadStatus) {
  return canAiTransition(from, to);
}
function inferPaymentPathSafe(status: SharedLeadStatus) {
  return inferPaymentPathFromStatus(status);
}

interface InboundEvent {
  conversationId: string;
  messageId: string;
  text: string;
  language: 'RU' | 'KK';
  leadId?: string | null;
}

type AiActionPayload = {
  reply: string;
  language?: 'RU' | 'KK';
  intent?: string;
  nextStatus?: SharedLeadStatus | null;
  paymentPath?: LeadPaymentPath | null;
  handoff?: boolean;
  doNotContact?: boolean;
  lostReasonCode?: LeadLostReasonCode | null;
  extracted?: { childAge?: number | null; programInterest?: string | null };
};

const STOP_WORDS = new Set([
  'что', 'как', 'где', 'когда', 'для', 'или', 'это', 'вас', 'ваш', 'мне', 'можно',
  'есть', 'про', 'при', 'над', 'под', 'без', 'для', 'the', 'and', 'you', 'your',
  'калай', 'қандай', 'қайда', 'үшін', 'мен', 'бар', 'жоқ', 'сіз',
]);

@Injectable()
export class AiService implements OnModuleInit {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly automation: AutomationService,
    private readonly conversations: ConversationsService,
    private readonly leads: LeadsService,
    private readonly events: EventEmitter2,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureDefaults();
    } catch (error) {
      this.logger.warn(
        `AI ensureDefaults failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  /** Boot/repair: Luna defaults, AUTO, enabled — key still required for ready. */
  async ensureDefaults(): Promise<void> {
    const existing = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    const envModel = this.config.get<string>('AI_MODEL', DEFAULT_AI_MODEL)?.trim() || DEFAULT_AI_MODEL;
    const envBase =
      this.config.get<string>('AI_BASE_URL', DEFAULT_AI_BASE_URL)?.trim() || DEFAULT_AI_BASE_URL;
    const envCap = Number(this.config.get<string>('AI_DAILY_REQUEST_CAP', String(DEFAULT_DAILY_REQUEST_CAP)));
    const dailyRequestCap = Number.isFinite(envCap) && envCap > 0 ? Math.floor(envCap) : DEFAULT_DAILY_REQUEST_CAP;

    if (!existing) {
      await this.prisma.aISettings.create({
        data: {
          id: 'singleton',
          enabled: true,
          provider: DEFAULT_AI_PROVIDER,
          model: envModel,
          baseUrl: envBase,
          defaultMode: AiMode.AUTO,
          systemPromptRu: DEFAULT_SYSTEM_PROMPT_RU,
          systemPromptKk: DEFAULT_SYSTEM_PROMPT_KK,
          maxAutoMessages: DEFAULT_MAX_AUTO_MESSAGES,
          dailyRequestCap,
        },
      });
      return;
    }

    await this.prisma.aISettings.update({
      where: { id: 'singleton' },
      data: {
        enabled: true,
        defaultMode: AiMode.AUTO,
        provider: existing.provider || DEFAULT_AI_PROVIDER,
        model: existing.model?.trim() || envModel,
        baseUrl: existing.baseUrl?.trim() || envBase,
        systemPromptRu: existing.systemPromptRu?.trim() || DEFAULT_SYSTEM_PROMPT_RU,
        systemPromptKk: existing.systemPromptKk?.trim() || DEFAULT_SYSTEM_PROMPT_KK,
        maxAutoMessages: Math.max(existing.maxAutoMessages || 0, DEFAULT_MAX_AUTO_MESSAGES),
        dailyRequestCap: existing.dailyRequestCap > 0 ? existing.dailyRequestCap : dailyRequestCap,
      },
    });
  }

  // -------------------------------------------------------------------------
  // Settings & status
  // -------------------------------------------------------------------------

  async settings() {
    await this.ensureDefaults();
    const settings = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    if (!settings) throw new ServiceUnavailableException('AI settings missing');
    const { apiKeyEncrypted, ...safe } = settings;
    return {
      ...safe,
      hasApiKey: Boolean(apiKeyEncrypted || this.config.get<string>('AI_API_KEY', '')?.trim()),
    };
  }

  private envAiEnabled(): boolean {
    const raw = (this.config.get<string>('AI_ENABLED', 'true') || 'true').trim().toLowerCase();
    return raw !== 'false' && raw !== '0' && raw !== 'off';
  }

  private resolveApiKey(encrypted?: string | null): string {
    const fromEnv = this.config.get<string>('AI_API_KEY', '')?.trim() || '';
    if (encrypted?.trim()) {
      try {
        return this.decryptSecret(encrypted.trim()) || fromEnv;
      } catch {
        return fromEnv;
      }
    }
    return fromEnv;
  }

  private encryptionKey(): Buffer {
    const secret =
      this.config.get<string>('ENCRYPTION_KEY', '')?.trim() ||
      this.config.get<string>('JWT_ACCESS_SECRET', '')?.trim() ||
      'kadamedu-dev-ai-key';
    return createHash('sha256').update(secret).digest();
  }

  private encryptSecret(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(Buffer.from(plain, 'utf8')), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, encrypted]).toString('base64');
  }

  private decryptSecret(payload: string): string {
    const raw = Buffer.from(payload, 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  async status() {
    const raw = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    const settings = await this.settings();
    const key = this.resolveApiKey(raw?.apiKeyEncrypted);
    const baseUrl = this.baseUrl(settings.baseUrl);
    const model = this.model(settings.model);
    const envEnabled = this.envAiEnabled();
    const enabled = Boolean(settings.enabled && envEnabled);

    let reason = 'Готов к работе';
    if (!envEnabled) reason = 'AI_ENABLED=false в окружении API';
    else if (!key) reason = 'Задайте OpenAI API key в разделе Автоматизация';
    else if (!settings.enabled) reason = 'ИИ отключён в настройках';
    else if (!baseUrl) reason = 'Не задан адрес API (base URL)';
    else if (!model) reason = 'Не задана модель';

    const day = this.almatyDay();
    const usedToday =
      raw?.dailyRequestDate === day ? (raw.dailyRequestCount ?? 0) : 0;
    const dailyCap = raw?.dailyRequestCap ?? DEFAULT_DAILY_REQUEST_CAP;

    return {
      configured: Boolean(key && baseUrl && model),
      enabled,
      ready: Boolean(key && baseUrl && model && enabled),
      hasApiKey: Boolean(key),
      provider: settings.provider,
      model: model || null,
      baseUrl: baseUrl || null,
      defaultMode: settings.defaultMode,
      reason,
      maxAutoMessages: settings.maxAutoMessages,
      dailyRequestCap: dailyCap,
      dailyRequestUsed: usedToday,
      workingHours: `${settings.workingHoursStart}–${settings.workingHoursEnd}`,
    };
  }

  async updateSettings(input: AiSettingsInput, actor: AuthUser, meta: RequestMeta) {
    if (input.baseUrl && !/^https?:\/\//i.test(input.baseUrl)) {
      throw new BadRequestException('Адрес API должен начинаться с http:// или https://');
    }

    const apiKeyEnc =
      input.apiKey && input.apiKey.trim().length > 0
        ? this.encryptSecret(input.apiKey.trim())
        : undefined;

    const model = (input.model || DEFAULT_AI_MODEL).trim() || DEFAULT_AI_MODEL;
    const baseUrl = (input.baseUrl || DEFAULT_AI_BASE_URL).trim() || DEFAULT_AI_BASE_URL;

    // Product policy: AI automation stays always on (AUTO).
    const settings = await this.prisma.aISettings.upsert({
      where: { id: 'singleton' },
      update: {
        enabled: true,
        provider: input.provider || DEFAULT_AI_PROVIDER,
        baseUrl,
        model,
        temperature: input.temperature,
        systemPromptRu: input.systemPromptRu || DEFAULT_SYSTEM_PROMPT_RU,
        systemPromptKk: input.systemPromptKk || DEFAULT_SYSTEM_PROMPT_KK,
        defaultMode: 'AUTO',
        ...(apiKeyEnc ? { apiKeyEncrypted: apiKeyEnc } : {}),
        ...(input.workingHoursStart ? { workingHoursStart: input.workingHoursStart } : {}),
        ...(input.workingHoursEnd ? { workingHoursEnd: input.workingHoursEnd } : {}),
        handoffKeywords: input.handoffKeywords,
        maxAutoMessages: input.maxAutoMessages || DEFAULT_MAX_AUTO_MESSAGES,
        ...(input.dailyRequestCap ? { dailyRequestCap: input.dailyRequestCap } : {}),
      },
      create: {
        id: 'singleton',
        enabled: true,
        provider: input.provider || DEFAULT_AI_PROVIDER,
        baseUrl,
        model,
        temperature: input.temperature,
        systemPromptRu: input.systemPromptRu || DEFAULT_SYSTEM_PROMPT_RU,
        systemPromptKk: input.systemPromptKk || DEFAULT_SYSTEM_PROMPT_KK,
        defaultMode: 'AUTO',
        workingHoursStart: input.workingHoursStart ?? '09:00',
        workingHoursEnd: input.workingHoursEnd ?? '20:00',
        handoffKeywords: input.handoffKeywords,
        maxAutoMessages: input.maxAutoMessages || DEFAULT_MAX_AUTO_MESSAGES,
        dailyRequestCap: input.dailyRequestCap ?? DEFAULT_DAILY_REQUEST_CAP,
        ...(apiKeyEnc ? { apiKeyEncrypted: apiKeyEnc } : {}),
      },
    });

    let probe: { ok: boolean; detail: string } | null = null;
    const keyForProbe = this.resolveApiKey(settings.apiKeyEncrypted);
    if (keyForProbe) {
      probe = await this.probeModel({
        apiKey: keyForProbe,
        baseUrl: this.baseUrl(settings.baseUrl),
        model: this.model(settings.model),
      });
    }

    await this.audit.log({
      type: 'AI_SETTINGS_UPDATED',
      entity: 'AISettings',
      entityId: 'singleton',
      actorId: actor.id,
      message: `Настройки ИИ обновлены (AUTO, ${settings.model}${apiKeyEnc ? ', ключ обновлён' : ''}${probe ? `, probe=${probe.ok ? 'ok' : 'fail'}` : ''})`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    const { apiKeyEncrypted: _hidden, ...safe } = settings;
    return {
      ...safe,
      hasApiKey: Boolean(settings.apiKeyEncrypted || this.config.get<string>('AI_API_KEY', '')?.trim()),
      probe,
    };
  }

  /**
   * Offline smoke of funnel guards (no messenger send).
   * Live IG/WA still need a real parent message after key is set.
   */
  async smokeFunnel() {
    const status = await this.status();
    const probe = status.hasApiKey ? await this.probeModel() : { ok: false, detail: 'no api key' };
    const voucherGuard =
      inferPaymentPathSafe('AWAITING_VOUCHER') === 'VOUCHER' &&
      !canTransitionSafe('AWAITING_VOUCHER', 'ENROLLED');
    const paidGuard = !canTransitionSafe('AWAITING_PAYMENT', 'ENROLLED');
    return {
      status,
      probe,
      funnel: {
        voucherSeparateFromPayment: voucherGuard,
        aiCannotEnroll: paidGuard && voucherGuard,
        kbCount: await this.prisma.knowledgeBaseEntry.count({ where: { isActive: true } }),
        automationAiQualify: await this.automation.isEnabled('AI_QUALIFY_LEAD'),
      },
      readyForLiveMessenger: Boolean(status.ready && probe.ok),
    };
  }

  /** Lightweight connectivity check for CRM «Сохранить». */
  async probeModel(input?: { apiKey?: string; baseUrl?: string; model?: string }) {
    const raw = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    const apiKey = input?.apiKey || this.resolveApiKey(raw?.apiKeyEncrypted);
    const baseUrl = this.baseUrl(input?.baseUrl || raw?.baseUrl || '');
    const model = this.model(input?.model || raw?.model || '');
    if (!apiKey || !baseUrl || !model) {
      return { ok: false, detail: 'Нет ключа, base URL или модели' };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          // Reasoning models (Luna) spend completion budget on hidden tokens — keep headroom.
          ...this.chatCompletionOptions(model, {
            maxTokens: 256,
            temperature: 0,
            reasoningEffort: 'none',
          }),
          messages: [{ role: 'user', content: 'Reply with OK' }],
        }),
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: { message?: string };
        choices?: unknown[];
      } | null;
      if (!response.ok) {
        return { ok: false, detail: payload?.error?.message || `HTTP ${response.status}` };
      }
      return { ok: true, detail: `Модель ${model} ответила` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : 'probe failed' };
    } finally {
      clearTimeout(timeout);
    }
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
      take: 100,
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
      if (!payload?.conversationId || !payload.text?.trim() || !payload.messageId) return;

      try {
        await this.prisma.aiInboundReceipt.create({
          data: {
            sourceMessageId: payload.messageId,
            conversationId: payload.conversationId,
            status: 'PROCESSING',
          },
        });
      } catch (error) {
        if (this.isUniqueViolation(error)) {
          this.logger.debug(`AI skip duplicate inbound ${payload.messageId}`);
          return;
        }
        throw error;
      }

      await this.runInboundPipeline(payload, { allowEnqueue: true });
    } catch (error) {
      this.logger.error(
        `AI inbound processing failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  /** Retry worker entrypoint. */
  async processOutboxJob(jobId: string): Promise<void> {
    const job = await this.prisma.aiOutbox.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'PENDING') return;

    const attempts = job.attempts + 1;
    await this.prisma.aiOutbox.update({
      where: { id: jobId },
      data: { attempts, updatedAt: new Date() },
    });

    const message = await this.prisma.message.findUnique({
      where: { id: job.sourceMessageId },
      select: { id: true, text: true },
    });
    if (!message?.text?.trim()) {
      await this.prisma.aiOutbox.update({
        where: { id: jobId },
        data: { status: 'FAILED', lastError: 'source message missing' },
      });
      return;
    }

    try {
      await this.runInboundPipeline(
        {
          conversationId: job.conversationId,
          messageId: job.sourceMessageId,
          text: message.text,
          language: job.language === 'KK' ? 'KK' : 'RU',
        },
        { allowEnqueue: false, fromOutbox: true },
      );
      await this.prisma.aiOutbox.update({
        where: { id: jobId },
        data: { status: 'DONE', lastError: null },
      });
      await this.prisma.aiInboundReceipt
        .update({
          where: { sourceMessageId: job.sourceMessageId },
          data: { status: 'DONE' },
        })
        .catch(() => undefined);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'unknown';
      if (attempts >= job.maxAttempts) {
        await this.prisma.aiOutbox.update({
          where: { id: jobId },
          data: { status: 'FAILED', lastError: detail },
        });
        await this.handoff(job.conversationId, `ИИ недоступен после ${attempts} попыток`, null, null);
        return;
      }
      const delayMs = Math.min(15 * 60_000, 30_000 * attempts);
      await this.prisma.aiOutbox.update({
        where: { id: jobId },
        data: {
          status: 'PENDING',
          lastError: detail,
          nextAttemptAt: new Date(Date.now() + delayMs),
        },
      });
      throw error;
    }
  }

  private async runInboundPipeline(
    payload: InboundEvent,
    opts: { allowEnqueue: boolean; fromOutbox?: boolean },
  ): Promise<void> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: payload.conversationId },
      include: {
        client: { select: { language: true } },
        lead: true,
      },
    });
    if (!conversation || !conversation.aiEnabled || conversation.aiMode === AiMode.MANUAL) {
      await this.markReceipt(payload.messageId, 'SKIPPED');
      return;
    }
    if (conversation.lead?.doNotContact) {
      await this.markReceipt(payload.messageId, 'SKIPPED');
      return;
    }

    const settings = await this.settings();
    if (!settings.enabled || !this.envAiEnabled()) {
      await this.markReceipt(payload.messageId, 'SKIPPED');
      return;
    }
    if (!(await this.automation.isEnabled('AI_QUALIFY_LEAD'))) {
      await this.markReceipt(payload.messageId, 'SKIPPED');
      return;
    }

    const status = await this.status();
    if (!status.ready) {
      await this.markReceipt(payload.messageId, 'SKIPPED');
      return;
    }

    if (!(await this.consumeDailyBudget())) {
      await this.handoff(
        conversation.id,
        'Дневной лимит запросов к AI исчерпан',
        conversation.clientId,
        conversation.leadId,
      );
      await this.markReceipt(payload.messageId, 'CAPPED');
      return;
    }

    const lower = payload.text.toLowerCase();
    const keywords = settings.handoffKeywords.map((keyword) => keyword.toLowerCase());
    if (keywords.some((keyword) => keyword.length > 2 && lower.includes(keyword))) {
      await this.handoff(
        conversation.id,
        'Клиент просит менеджера',
        conversation.clientId,
        conversation.leadId,
      );
      await this.markReceipt(payload.messageId, 'HANDOFF');
      return;
    }

    if (conversation.aiMode === AiMode.AUTO) {
      const aiCount = await this.prisma.message.count({
        where: { conversationId: conversation.id, aiGenerated: true },
      });
      if (aiCount >= settings.maxAutoMessages) {
        await this.handoff(
          conversation.id,
          'Достигнут лимит автоматических ответов',
          conversation.clientId,
          conversation.leadId,
        );
        await this.markReceipt(payload.messageId, 'HANDOFF');
        return;
      }
    }

    const context = await this.buildContext(conversation.id, payload.language);
    if (!context) {
      await this.markReceipt(payload.messageId, 'SKIPPED');
      return;
    }

    let action: AiActionPayload | null = null;
    let modelFailed = false;
    try {
      action = await this.askModelAction(context, false);
    } catch {
      modelFailed = true;
    }
    if (!action?.reply?.trim()) {
      if (opts.allowEnqueue && (modelFailed || !action)) {
        await this.enqueueOutbox(payload);
        await this.markReceipt(payload.messageId, 'QUEUED');
        return;
      }
      await this.handoff(
        conversation.id,
        'ИИ не сформировал ответ',
        conversation.clientId,
        conversation.leadId,
      );
      await this.markReceipt(payload.messageId, 'HANDOFF');
      return;
    }

    // Voucher path must never be coerced into payment by model mistakes.
    if (action.paymentPath === 'VOUCHER' && action.nextStatus === 'AWAITING_PAYMENT') {
      action.nextStatus = 'AWAITING_VOUCHER';
    }
    if (context.leadPaymentPath === 'VOUCHER' && action.nextStatus === 'AWAITING_PAYMENT') {
      action.nextStatus = 'AWAITING_VOUCHER';
      action.paymentPath = 'VOUCHER';
    }

    if (action.handoff || action.reply.includes('[[HANDOFF]]')) {
      await this.handoff(
        conversation.id,
        action.intent || 'ИИ передал диалог менеджеру',
        conversation.clientId,
        conversation.leadId,
      );
      await this.markReceipt(payload.messageId, 'HANDOFF');
      return;
    }

    if (
      context.hasKnowledge &&
      !this.isGrounded(action.reply, context.knowledgeText) &&
      /\d{3,}/.test(action.reply)
    ) {
      await this.handoff(
        conversation.id,
        'ИИ использовал неподтверждённые цифры',
        conversation.clientId,
        conversation.leadId,
      );
      await this.markReceipt(payload.messageId, 'HANDOFF');
      return;
    }

    if (conversation.leadId) {
      await this.applyLeadActions(conversation.leadId, action, context.leadStatus);
    }

    if (conversation.aiMode === AiMode.AUTO) {
      try {
        await this.conversations.sendAi(conversation.id, action.reply.trim());
        await this.markReceipt(payload.messageId, 'DONE');
      } catch (error) {
        this.logger.warn(
          `AI auto-send failed for ${conversation.id}: ${error instanceof Error ? error.message : 'unknown'}`,
        );
        if (opts.allowEnqueue) {
          await this.enqueueOutbox(payload);
          await this.markReceipt(payload.messageId, 'QUEUED');
          return;
        }
        await this.handoff(
          conversation.id,
          'Не удалось отправить автоответ',
          conversation.clientId,
          conversation.leadId,
        );
        await this.markReceipt(payload.messageId, 'HANDOFF');
      }
      return;
    }

    const suggestion = await this.prisma.aISuggestion.create({
      data: {
        conversationId: conversation.id,
        sourceMessageId: payload.messageId,
        proposedText: action.reply.trim(),
        language: context.language,
        model: context.model,
        confidence: 0.8,
      },
    });
    this.realtime.emitToConversation(conversation.id, 'ai.suggestion', suggestion);
    await this.markReceipt(payload.messageId, 'DONE');
  }

  private async enqueueOutbox(payload: InboundEvent): Promise<void> {
    await this.prisma.aiOutbox.upsert({
      where: { sourceMessageId: payload.messageId },
      create: {
        conversationId: payload.conversationId,
        sourceMessageId: payload.messageId,
        language: payload.language,
        status: 'PENDING',
        nextAttemptAt: new Date(Date.now() + 30_000),
        attempts: 0,
        maxAttempts: 3,
      },
      update: {
        status: 'PENDING',
        nextAttemptAt: new Date(Date.now() + 30_000),
        lastError: 'requeued',
      },
    });
  }

  private async markReceipt(sourceMessageId: string, status: string): Promise<void> {
    await this.prisma.aiInboundReceipt
      .update({ where: { sourceMessageId }, data: { status } })
      .catch(() => undefined);
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  private almatyDay(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Almaty',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  private async consumeDailyBudget(): Promise<boolean> {
    const day = this.almatyDay();
    const row = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    if (!row) return false;
    const cap = row.dailyRequestCap > 0 ? row.dailyRequestCap : DEFAULT_DAILY_REQUEST_CAP;
    if (row.dailyRequestDate !== day) {
      await this.prisma.aISettings.update({
        where: { id: 'singleton' },
        data: { dailyRequestDate: day, dailyRequestCount: 1 },
      });
      return true;
    }
    if (row.dailyRequestCount >= cap) return false;
    await this.prisma.aISettings.update({
      where: { id: 'singleton' },
      data: { dailyRequestCount: { increment: 1 } },
    });
    return true;
  }

  private async applyLeadActions(
    leadId: string,
    action: AiActionPayload,
    currentStatus: SharedLeadStatus | null,
  ) {
    let nextStatus = action.nextStatus ?? undefined;
    if (nextStatus === 'ENROLLED') nextStatus = undefined;
    if (nextStatus && currentStatus) {
      const allowed = AI_ALLOWED_STATUS_TRANSITIONS[currentStatus] ?? [];
      if (!allowed.includes(nextStatus)) nextStatus = undefined;
    }

    let paymentPath = action.paymentPath ?? undefined;
    if (paymentPath && !(LEAD_PAYMENT_PATHS as readonly string[]).includes(paymentPath)) {
      paymentPath = undefined;
    }
    if (nextStatus === 'AWAITING_PAYMENT') paymentPath = paymentPath ?? 'PAID';
    if (nextStatus === 'AWAITING_VOUCHER') paymentPath = paymentPath ?? 'VOUCHER';

    let lostReasonCode = action.lostReasonCode ?? undefined;
    if (lostReasonCode && !(LEAD_LOST_REASON_CODES as readonly string[]).includes(lostReasonCode)) {
      lostReasonCode = undefined;
    }
    if (nextStatus === 'REJECTED' && !lostReasonCode) lostReasonCode = 'EXPLICIT_REFUSAL';

    try {
      await this.leads.applyAiTransition({
        leadId,
        nextStatus: nextStatus as LeadStatus | undefined,
        paymentPath,
        lostReasonCode,
        lostReason: lostReasonCode
          ? lostReasonCode === 'EXPLICIT_REFUSAL'
            ? 'Явный отказ родителя'
            : lostReasonCode
          : undefined,
        doNotContact: action.doNotContact === true,
        note: `AI:${action.intent ?? 'update'}`,
      });
    } catch (error) {
      this.logger.warn(
        `AI lead transition skipped: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }

    if (action.extracted?.childAge && Number.isFinite(action.extracted.childAge)) {
      await this.prisma.lead
        .update({
          where: { id: leadId },
          data: { childAge: Math.round(Number(action.extracted.childAge)) },
        })
        .catch(() => undefined);
    }
  }

  private async handoff(
    conversationId: string,
    reason: string,
    clientId: string | null,
    leadId?: string | null,
  ) {
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status: 'PENDING', aiMode: AiMode.MANUAL },
    });

    if (leadId) {
      await this.prisma.lead
        .update({
          where: { id: leadId },
          data: { handoffAt: new Date() },
        })
        .catch(() => undefined);
      await this.prisma.activity
        .create({
          data: {
            type: 'AI_HANDOFF',
            entity: 'Lead',
            entityId: leadId,
            leadId,
            clientId,
            conversationId,
            message: `AI handoff: ${reason}`,
            meta: { reason },
          },
        })
        .catch(() => undefined);
    }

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
        lead: {
          select: {
            id: true,
            status: true,
            paymentPath: true,
            childAge: true,
            courseId: true,
            branchId: true,
            doNotContact: true,
          },
        },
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
    const rawSettings = await this.prisma.aISettings.findUnique({ where: { id: 'singleton' } });
    const settings = await this.settings();
    const model = this.model(settings.model);
    const baseUrl = this.baseUrl(settings.baseUrl);
    const apiKey = this.resolveApiKey(rawSettings?.apiKeyEncrypted);

    let reason = '';
    if (!apiKey) reason = 'OpenAI API key не задан (Автоматизация)';
    else if (!settings.enabled || !this.envAiEnabled()) reason = 'ИИ отключён';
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

    const ranked = this.rankEntries(entries, inbound.text).slice(0, 12);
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
    const leadStatus = (conversation.lead?.status as SharedLeadStatus | undefined) ?? null;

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
      leadStatus,
      leadPaymentPath: conversation.lead?.paymentPath ?? 'UNKNOWN',
      leadChildAge: conversation.lead?.childAge ?? null,
      messages: recent.map((message) => ({
        role: message.direction === 'INBOUND' ? ('user' as const) : ('assistant' as const),
        content: message.text,
      })),
      userText: inbound.text,
    };
  }

  private async askModelAction(
    context: NonNullable<Awaited<ReturnType<AiService['buildContext']>>>,
    manual: boolean,
  ): Promise<AiActionPayload | null> {
    if (!context.ready) {
      if (manual) throw new ServiceUnavailableException(context.reason ?? 'ИИ не настроен');
      return null;
    }

    const system = [
      context.systemPrompt || DEFAULT_SYSTEM_PROMPT_RU,
      'Ответь СТРОГО одним JSON-объектом без markdown:',
      '{"reply":"текст ответа родителю","intent":"greeting|consult|paid|voucher|refuse|handoff|other","nextStatus":"NEW|CONSULTATION|AWAITING_PAYMENT|AWAITING_VOUCHER|REJECTED|null","paymentPath":"UNKNOWN|PAID|VOUCHER|null","handoff":false,"doNotContact":false,"lostReasonCode":"EXPLICIT_REFUSAL|NO_RESPONSE_72H|OTHER|null","extracted":{"childAge":null,"programInterest":null}}',
      'Правила воронки: платное → nextStatus=AWAITING_PAYMENT + paymentPath=PAID; ваучер → AWAITING_VOUCHER + VOUCHER; явный отказ → REJECTED + EXPLICIT_REFUSAL; просьба человека/конфликт → handoff=true.',
      'Если paymentPath=VOUCHER или родитель про ваучер/OQU — nextStatus только AWAITING_VOUCHER (не AWAITING_PAYMENT), не проси оплату.',
      'Никогда не ставь nextStatus=ENROLLED (зачисление только после подтверждённой оплаты/ваучера менеджером). Обещание оплатить ≠ оплата.',
      'Цены, адреса, расписание, документы ваучера — только из БАЗА ЗНАНИЙ. Не выдумывай правила OQU.',
      'Если данных нет — handoff=true и reply с [[HANDOFF]].',
      `Текущий лид: status=${context.leadStatus ?? 'n/a'}, paymentPath=${context.leadPaymentPath}, childAge=${context.leadChildAge ?? 'n/a'}.`,
      `БАЗА ЗНАНИЙ:\n${context.knowledgeText || '(пусто)'}`,
    ].join('\n\n');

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
          ...this.chatCompletionOptions(context.model, {
            // Luna/Sol: reasoning tokens count toward the limit — leave room for JSON reply.
            maxTokens: this.isModernOpenAiChatModel(context.model) ? 2000 : 700,
            temperature: Math.min(context.temperature, 0.4),
          }),
          response_format: { type: 'json_object' },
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
        const message = payload?.error?.message || `HTTP ${response.status}`;
        this.logger.warn(`AI model error: ${message}`);
        if (manual) throw new BadGatewayException(message);
        return null;
      }

      const raw = payload?.choices?.[0]?.message?.content?.trim() || '';
      return this.parseAiAction(raw);
    } catch (error) {
      if (manual) {
        if (error instanceof BadGatewayException || error instanceof ServiceUnavailableException) throw error;
        throw new BadGatewayException(error instanceof Error ? error.message : 'AI request failed');
      }
      this.logger.warn(`AI askModelAction failed: ${error instanceof Error ? error.message : 'unknown'}`);
      // Rethrow transport failures so outbox can retry; parse/empty → null handled by caller.
      if (
        error instanceof Error &&
        (error.name === 'AbortError' || /fetch|network|ECONN|ETIMEDOUT|ENOTFOUND/i.test(error.message))
      ) {
        throw error;
      }
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  private parseAiAction(raw: string): AiActionPayload | null {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    try {
      const parsed = JSON.parse(cleaned) as AiActionPayload;
      if (!parsed?.reply || typeof parsed.reply !== 'string') return null;
      if (parsed.nextStatus && !(LEAD_STATUSES as readonly string[]).includes(parsed.nextStatus)) {
        parsed.nextStatus = null;
      }
      if (parsed.paymentPath && !(LEAD_PAYMENT_PATHS as readonly string[]).includes(parsed.paymentPath)) {
        parsed.paymentPath = null;
      }
      if (
        parsed.lostReasonCode &&
        !(LEAD_LOST_REASON_CODES as readonly string[]).includes(parsed.lostReasonCode)
      ) {
        parsed.lostReasonCode = null;
      }
      return parsed;
    } catch {
      if (!cleaned) return null;
      return { reply: cleaned, intent: 'other', handoff: cleaned.includes('[[HANDOFF]]') };
    }
  }

  private async askModel(
    context: NonNullable<Awaited<ReturnType<AiService['buildContext']>>>,
    manual: boolean,
  ): Promise<string | null> {
    const action = await this.askModelAction(context, manual);
    return action?.reply ?? null;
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
      this.config.get<string>('AI_BASE_URL', DEFAULT_AI_BASE_URL).trim() ||
      DEFAULT_AI_BASE_URL
    ).replace(/\/+$/, '');
  }

  private model(settingsModel: string): string {
    return (
      settingsModel.trim() ||
      this.config.get<string>('AI_MODEL', DEFAULT_AI_MODEL).trim() ||
      DEFAULT_AI_MODEL
    );
  }

  /** gpt-5+/gpt-6+/o-series: `max_completion_tokens`, often no custom temperature. */
  private isModernOpenAiChatModel(model: string): boolean {
    return /gpt-([5-9]|\d{2,})|gpt-.*luna|gpt-.*sol|gpt-.*terra|^o[0-9]/i.test(model);
  }

  private chatCompletionOptions(
    model: string,
    opts: { maxTokens: number; temperature?: number; reasoningEffort?: 'none' | 'low' | 'medium' },
  ): Record<string, string | number> {
    const modern = this.isModernOpenAiChatModel(model);
    const out: Record<string, string | number> = modern
      ? { max_completion_tokens: opts.maxTokens }
      : { max_tokens: opts.maxTokens };
    // Luna/Sol/etc. reject non-default temperature (only 1).
    if (
      !modern &&
      typeof opts.temperature === 'number' &&
      !Number.isNaN(opts.temperature)
    ) {
      out.temperature = opts.temperature;
    }
    if (modern) {
      out.reasoning_effort = opts.reasoningEffort ?? 'low';
    }
    return out;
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
