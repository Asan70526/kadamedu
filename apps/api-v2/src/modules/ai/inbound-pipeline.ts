import {
  AI_ALLOWED_STATUS_TRANSITIONS,
  LEAD_LOST_REASON_CODES,
  LEAD_PAYMENT_PATHS,
  LEAD_STATUSES,
  type LeadLostReasonCode,
  type LeadPaymentPath,
  type LeadStatus,
} from '@kadamedu/shared';
import type { Sql } from '../../db/client';
import { decryptCredentials, type WhatsAppCloudCredentials } from '../messaging/credentials';
import { sendCloudMessage, sendTelegramTyping } from '../messaging/providers';
import { notifyMessageStatus, notifyMessageStored } from '../messaging/realtime-notify';
import { notifyBridgeOutbox } from '../messaging/wa-bridge';
import { notifyIgBridgeOutbox } from '../messaging/ig-bridge';
import {
  detectHandoff,
  handoffClientMessage,
  handoffConversation,
  type HandoffReasonCode,
} from '../handoff/service';
import { DEFAULT_SYSTEM_PROMPT_KK, DEFAULT_SYSTEM_PROMPT_RU } from './prompts';
import { looksKazakh, stopConfirmation } from '../broadcasts/core';
import {
  handleBroadcastInbound,
  markReplyDone,
  reminderPromptBlock,
  type BroadcastReplyContext,
} from '../broadcasts/service';

type Row = Record<string, any> & { id: string };

export type InboundAiEvent = {
  conversationId: string;
  messageId: string;
  text: string;
};

type AiAction = {
  reply: string;
  intent?: string | null;
  nextStatus?: LeadStatus | null;
  paymentPath?: LeadPaymentPath | null;
  handoff?: boolean;
  /** Why a manager is needed: client_request | complaint | payment | unsure. */
  handoffReason?: string | null;
  /** One sentence for the manager: what the client wants. */
  summary?: string | null;
  /** Reply to a reminder: the parent says they paid / signed the OQU attendance sheet. */
  campaignDone?: boolean;
  doNotContact?: boolean;
  lostReasonCode?: LeadLostReasonCode | null;
  /** Everything needed is collected and the parent chose a time: a manager should take over. */
  readyForManager?: boolean;
  extracted?: {
    childAge?: number | null;
    childName?: string | null;
    programInterest?: string | null;
    /** Must be one of the ids from the КАТАЛОГ block, or null. */
    branchId?: string | null;
    courseId?: string | null;
  };
};

type CatalogBranch = { id: string; name: string; address: string };
type CatalogCourse = { id: string; title: string; ageFrom: number | null; ageTo: number | null };

const DEFAULT_MODEL = 'gpt-6-luna';
/** Messages of history sent to the model: enough to remember what was already agreed. */
const HISTORY_LIMIT = 24;
/** A new greeting is fine only if we have not written to the parent for this long. */
const GREETING_GAP_HOURS = 12;
const GREETING_RE =
  /^\s*(здравствуйте|здраствуйте|добрый\s+(день|вечер|утро)|доброе\s+утро|привет(ствую)?|сәлеметсіз\s*бе|сәлем|қайырлы\s+(күн|кеш|таң))(?![\p{L}])(?:\s*,\s*[\p{L}-]+)?[\s,!.)]*(?:[^\s\p{L}\p{N}]{1,3}\s*)?/iu;

const FILLER_OPENER_RE = /^\s*(продолжаем|продолжим|итак)\s*[:,.!—-]\s*/iu;

/** Drop template openers like «Продолжаем:» that the model uses instead of a greeting. */
function stripFillerOpener(reply: string): string {
  const match = reply.match(FILLER_OPENER_RE);
  if (!match) return reply;
  const rest = reply.slice(match[0].length).trimStart();
  return rest.length < 8 ? reply : rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Drop a leading «Здравствуйте!» from a reply when the conversation is already going. */
function stripRepeatedGreeting(reply: string): string {
  const match = reply.match(GREETING_RE);
  if (!match) return reply;
  const rest = reply.slice(match[0].length).trimStart();
  if (rest.length < 8) return reply;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function chatCompletionOptions(
  model: string,
  maxTokens: number,
  temperature?: number,
  reasoningEffort: string = 'low',
): Record<string, string | number> {
  const modern = /gpt-([5-9]|\d{2,})|gpt-.*luna|gpt-.*sol|gpt-.*terra|^o[0-9]/i.test(model);
  const options: Record<string, string | number> = modern
    ? { max_completion_tokens: maxTokens }
    : { max_tokens: maxTokens };
  if (!modern && typeof temperature === 'number') options.temperature = temperature;
  // 'none' answered fast but lost track of the dialog (asked for the branch again after the
  // parent named it). 'low' thinks briefly: a little slower, much better at following context.
  if (modern) options.reasoning_effort = reasoningEffort;
  return options;
}

async function encryptionKey(env: Env): Promise<CryptoKey> {
  const seed = env.ENCRYPTION_KEY?.trim() || env.JWT_ACCESS_SECRET?.trim() || 'kadamedu-dev-ai-key';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function decryptApiKey(env: Env, payload: string | null | undefined): Promise<string> {
  if (!payload) return env.AI_API_KEY?.trim() ?? '';
  try {
    const bytes = fromBase64(payload);
    if (bytes.length < 28) return env.AI_API_KEY?.trim() ?? '';
    const iv = bytes.subarray(0, 12);
    const tag = bytes.subarray(12, 28);
    const data = bytes.subarray(28);
    const ciphertextAndTag = new Uint8Array(data.length + tag.length);
    ciphertextAndTag.set(data);
    ciphertextAndTag.set(tag, data.length);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, tagLength: 128 },
      await encryptionKey(env),
      ciphertextAndTag,
    );
    return new TextDecoder().decode(plain);
  } catch {
    return env.AI_API_KEY?.trim() ?? '';
  }
}

function normalizeStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value !== 'string') return [];
  const trimmed = value.trim();
  if (!trimmed || trimmed === '{}') return [];
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const inner = trimmed.slice(1, -1);
    if (!inner) return [];
    return (inner.match(/("(?:\\.|[^"]*")|[^,]+)/g) ?? [])
      .map((part) => {
        const item = part.trim();
        if (item.startsWith('"') && item.endsWith('"')) {
          return item.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
        }
        return item;
      })
      .filter(Boolean);
  }
  return trimmed ? [trimmed] : [];
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2);
}

function rankKnowledge(
  entries: Array<{ category: string; question: string; answer: string }>,
  text: string,
) {
  const queryTokens = tokens(text);
  return entries
    .map((entry) => {
      const haystack = tokens(`${entry.question} ${entry.answer}`);
      let score = 0;
      for (const token of queryTokens) {
        if (haystack.includes(token)) score += 1;
      }
      return { entry, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((item) => item.entry);
}

function parseAiAction(raw: string): AiAction | null {
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    const parsed = JSON.parse(cleaned) as AiAction;
    if (parsed && typeof parsed.reply !== 'string') parsed.reply = '';
    if (!parsed || (!parsed.reply.trim() && parsed.handoff !== true)) return null;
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

async function applyLeadActions(
  sql: Sql,
  leadId: string,
  action: AiAction,
  currentStatus: LeadStatus | null,
): Promise<void> {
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

  const fromStatus = currentStatus;
  if (nextStatus || paymentPath || action.doNotContact === true || lostReasonCode) {
    if (nextStatus) {
      await sql`
        UPDATE leads SET
          status = ${nextStatus}::"LeadStatus",
          "kanbanPosition" = ${Date.now()},
          "updatedAt" = NOW()
        WHERE id = ${leadId}
      `;
    }
    if (paymentPath) {
      await sql`
        UPDATE leads SET "paymentPath" = ${paymentPath}::"LeadPaymentPath", "updatedAt" = NOW()
        WHERE id = ${leadId}
      `;
    }
    if (action.doNotContact === true) {
      await sql`UPDATE leads SET "doNotContact" = TRUE, "updatedAt" = NOW() WHERE id = ${leadId}`;
    }
    if (lostReasonCode) {
      await sql`
        UPDATE leads SET
          "lostReasonCode" = ${lostReasonCode},
          "lostReason" = ${lostReasonCode === 'EXPLICIT_REFUSAL' ? 'Явный отказ родителя' : lostReasonCode},
          "updatedAt" = NOW()
        WHERE id = ${leadId}
      `;
    }
    if (nextStatus && nextStatus !== fromStatus) {
      await sql`
        INSERT INTO lead_stage_history (id, "leadId", "fromStatus", "toStatus", note, "createdAt")
        VALUES (
          ${makeId()}, ${leadId},
          ${fromStatus}::"LeadStatus", ${nextStatus}::"LeadStatus",
          ${`AI:${action.intent ?? 'update'}`}, NOW()
        )
      `;
    }
  }

  if (action.extracted?.childAge && Number.isFinite(action.extracted.childAge)) {
    const age = Math.round(Number(action.extracted.childAge));
    await sql`UPDATE leads SET "childAge" = ${age}, "updatedAt" = NOW() WHERE id = ${leadId}`;
  }
}

/**
 * Remember what the parent told the AI (branch, course, child's name) on the lead, so the next
 * reply sees it under «ЧТО УЖЕ ИЗВЕСТНО» and managers see it in the CRM. Only ids from the
 * catalog are accepted. When the AI says the lead is ready, set a reminder for the manager.
 */
async function saveExtractedFacts(
  sql: Sql,
  leadId: string,
  action: AiAction & { readyForManager?: boolean },
  catalog: { branchIds: Set<string>; courseIds: Set<string>; hasNextAction: boolean },
): Promise<void> {
  const extracted = action.extracted ?? {};
  const branchId = typeof extracted.branchId === 'string' && catalog.branchIds.has(extracted.branchId)
    ? extracted.branchId
    : null;
  const courseId = typeof extracted.courseId === 'string' && catalog.courseIds.has(extracted.courseId)
    ? extracted.courseId
    : null;
  const childName = typeof extracted.childName === 'string'
    ? extracted.childName.trim().slice(0, 120)
    : '';
  if (branchId) await sql`UPDATE leads SET "branchId" = ${branchId}, "updatedAt" = NOW() WHERE id = ${leadId}`;
  if (courseId) await sql`UPDATE leads SET "courseId" = ${courseId}, "updatedAt" = NOW() WHERE id = ${leadId}`;
  if (childName.length >= 2) {
    await sql`UPDATE leads SET "childName" = ${childName}, "updatedAt" = NOW() WHERE id = ${leadId}`;
  }
  if (action.readyForManager === true && !catalog.hasNextAction) {
    await sql`
      UPDATE leads SET "nextActionAt" = NOW() + INTERVAL '30 minutes', "updatedAt" = NOW()
      WHERE id = ${leadId} AND "nextActionAt" IS NULL
    `;
  }
}

async function consumeDailyBudget(sql: Sql, cap: number, used: number, day: string): Promise<boolean> {
  if (used >= cap) return false;
  await sql`
    UPDATE ai_settings SET
      "dailyRequestCount" = CASE WHEN "dailyRequestDate" = ${day} THEN "dailyRequestCount" + 1 ELSE 1 END,
      "dailyRequestDate" = ${day},
      "updatedAt" = NOW()
    WHERE id = 'singleton'
  `;
  return true;
}

/**
 * One short text completion with the CRM's AI settings (used by «Рассылки» to write personal
 * reminders). Returns null when the AI is off, over its daily budget or the call fails.
 */
export async function completeText(
  env: Env,
  sql: Sql,
  input: { system: string; user: string; maxTokens?: number },
): Promise<string | null> {
  const settings = (await sql<Row[]>`SELECT * FROM ai_settings WHERE id = 'singleton'`)[0];
  const apiKey = await decryptApiKey(env, settings?.apiKeyEncrypted);
  const baseUrl = String(settings?.baseUrl || env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = String(settings?.model || env.AI_MODEL || DEFAULT_MODEL).trim();
  const envEnabled = (env.AI_ENABLED ?? 'true').trim().toLowerCase();
  if (envEnabled === 'false' || envEnabled === '0' || envEnabled === 'off' || !apiKey || !model) return null;
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const used = settings?.dailyRequestDate === day ? Number(settings.dailyRequestCount) || 0 : 0;
  const cap = Number(settings?.dailyRequestCap) > 0 ? Number(settings?.dailyRequestCap) : 800;
  if (!(await consumeDailyBudget(sql, cap, used, day))) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const modern = /gpt-([5-9]|\d{2,})|gpt-.*luna|gpt-.*sol|gpt-.*terra|^o[0-9]/i.test(model);
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        ...chatCompletionOptions(model, modern ? 2000 : (input.maxTokens ?? 400), 0.9, 'low'),
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content: input.user },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: string } }> }
      | null;
    const text = payload?.choices?.[0]?.message?.content?.trim() ?? '';
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * After an inbound messenger message is stored: AUTO reply + Kanban stage updates.
 */
export async function runInboundAiPipeline(
  env: Env,
  sql: Sql,
  event: InboundAiEvent,
): Promise<void> {
  const text = event.text.trim();
  if (!text) return;

  const conversations = await sql<Row[]>`
    SELECT c.id, c."clientId", c."leadId", c."channelId", c."aiEnabled",
      c."aiMode"::text AS "aiMode", c.status::text AS status,
      cl.language::text AS language,
      l.status::text AS "leadStatus",
      l."paymentPath"::text AS "leadPaymentPath",
      l."childAge" AS "leadChildAge",
      l."childName" AS "leadChildName",
      l."nextActionAt" AS "leadNextActionAt",
      l."courseId", l."branchId", l."doNotContact" AS "leadDoNotContact",
      co.title AS "courseTitle", b.name AS "branchName", b.address AS "branchAddress"
    FROM conversations c
    LEFT JOIN clients cl ON cl.id = c."clientId"
    LEFT JOIN leads l ON l.id = c."leadId"
    LEFT JOIN courses co ON co.id = l."courseId"
    LEFT JOIN branches b ON b.id = l."branchId"
    WHERE c.id = ${event.conversationId}
  `;
  const conversation = conversations[0];
  if (!conversation) return;

  // «Если родитель пишет на казахском — язык казахский» (for the AI and for reminders).
  if (conversation.clientId && conversation.language !== 'KK' && looksKazakh(text)) {
    await sql`UPDATE clients SET language = 'KK'::"Language", "updatedAt" = NOW() WHERE id = ${conversation.clientId}`;
    conversation.language = 'KK';
  }

  // «Рассылки»: «стоп» → no more broadcasts; a reply to a reminder updates its status.
  const broadcast = await handleBroadcastInbound(env, sql, {
    conversationId: conversation.id,
    clientId: conversation.clientId ?? null,
    text,
    aiEnabled: Boolean(conversation.aiEnabled),
  }).catch(() => null);
  if (broadcast?.type === 'stop' && broadcast.inCampaign) {
    if (conversation.aiEnabled) {
      const stopChannel = (await sql<Row[]>`
        SELECT id, type::text AS type, provider, "externalChannelId", "credentialsEncrypted",
          "isActive", status::text AS status
        FROM channels WHERE id = ${conversation.channelId} LIMIT 1
      `)[0];
      await deliverAiReply(env, sql, {
        conversationId: conversation.id,
        channelId: conversation.channelId,
        channel: stopChannel,
        externalChatId: null,
        replyText: stopConfirmation(conversation.language === 'KK' ? 'KK' : 'RU'),
      });
    }
    return;
  }
  const reminder: BroadcastReplyContext | null = broadcast?.type === 'reply' && broadcast.context.kind !== 'BROADCAST'
    ? broadcast.context
    : null;

  // Client wrote to us → full AUTO access (unless manager explicitly took over via aiEnabled=false).
  let aiMode = String(conversation.aiMode || 'AUTO');
  if (conversation.aiEnabled && (aiMode === 'SUGGEST' || aiMode === 'MANUAL')) {
    await sql`
      UPDATE conversations
      SET "aiMode" = 'AUTO'::"AiMode", status = 'OPEN'::"ConversationStatus", "updatedAt" = NOW()
      WHERE id = ${conversation.id}
    `;
    aiMode = 'AUTO';
  }

  if (!conversation.aiEnabled) return;
  if (conversation.leadDoNotContact) return;

  const [qualify, settingsRows, channelRows] = await Promise.all([
    sql<{ isEnabled: boolean }[]>`
      SELECT "isEnabled" FROM automation_rules WHERE key = 'AI_QUALIFY_LEAD'
    `,
    sql<Row[]>`SELECT * FROM ai_settings WHERE id = 'singleton'`,
    sql<Row[]>`
      SELECT id, type::text AS type, provider, "externalChannelId", "credentialsEncrypted",
        "isActive", status::text AS status
      FROM channels WHERE id = ${conversation.channelId}
      LIMIT 1
    `,
  ]);
  if (!(qualify[0]?.isEnabled ?? false)) return;

  const settings = settingsRows[0];
  const channel = channelRows[0];
  const language = conversation.language === 'KK' ? 'KK' : 'RU';
  let externalChatIdForTyping: string | null = null;

  /** Store an AI reply and send it through the chat's channel. */
  const deliver = (replyText: string) => deliverAiReply(env, sql, {
    conversationId: conversation.id,
    channelId: conversation.channelId,
    channel,
    externalChatId: externalChatIdForTyping,
    replyText,
  });

  /** Tell the client a manager is coming, switch autoreply off and alert the managers. */
  const handOff = async (reasonCode: HandoffReasonCode, wants?: string | null, details?: string | null) => {
    await deliver(handoffClientMessage(language));
    await handoffConversation(env, sql, {
      conversationId: conversation.id,
      reasonCode,
      wants: wants ?? null,
      details: details ?? null,
    });
  };
  const apiKey = await decryptApiKey(env, settings?.apiKeyEncrypted);
  const baseUrl = String(settings?.baseUrl || env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = String(settings?.model || env.AI_MODEL || DEFAULT_MODEL).trim();
  const envEnabled = (env.AI_ENABLED ?? 'true').trim().toLowerCase();
  const enabled = envEnabled !== 'false' && envEnabled !== '0' && envEnabled !== 'off';
  if (!enabled || !apiKey || !baseUrl || !model) return;

  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const used = settings?.dailyRequestDate === day ? Number(settings.dailyRequestCount) || 0 : 0;
  const cap = Number(settings?.dailyRequestCap) > 0 ? Number(settings?.dailyRequestCap) : 800;
  if (!(await consumeDailyBudget(sql, cap, used, day))) {
    await handOff('ai_failed', null, 'дневной лимит запросов к ИИ исчерпан');
    return;
  }

  // Show «печатает…» right away so the parent sees the reply is coming.
  if (channel?.type === 'TELEGRAM' && channel.provider === 'telegram-bot') {
    const meta = await sql<{ externalChatId: string }[]>`
      SELECT "externalChatId" FROM conversations WHERE id = ${conversation.id} LIMIT 1
    `;
    externalChatIdForTyping = meta[0]?.externalChatId ?? null;
    if (externalChatIdForTyping) await sendTelegramTyping(env, externalChatIdForTyping);
  }

  const handoffKeywords = normalizeStringArray(settings?.handoffKeywords).map((k) => k.toLowerCase());
  // Client asks for a person, complains / wants a refund, or raises a contract / discount question.
  let ruleHandoff = detectHandoff(text, handoffKeywords);
  // «Всё подписал, можете не спамить»: the reminder is done, thank the parent instead of calling a
  // manager. Payment problems («списали дважды», «отсрочка») and explicit requests for a person
  // still go to a manager.
  const reminderDone = reminder && (reminder.status === 'CONFIRMED' || reminder.status === 'PAID_PENDING');
  if (reminderDone && ruleHandoff && ruleHandoff !== 'payment' && !/менеджер|оператор|человек|адам/i.test(text)) {
    ruleHandoff = null;
  }
  if (ruleHandoff) {
    await handOff(ruleHandoff);
    return;
  }

  const maxAuto = Math.max(Number(settings?.maxAutoMessages) || 0, 40);
  const aiCount = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM messages
    WHERE "conversationId" = ${conversation.id} AND "aiGenerated" = TRUE
  `;
  if ((aiCount[0]?.count ?? 0) >= maxAuto) {
    await handOff('limit');
    return;
  }
  const [messages, knowledge, oquGroups, branchRows, courseRows] = await Promise.all([
    sql<Row[]>`
      SELECT id, direction::text AS direction, text, "createdAt" FROM messages
      WHERE "conversationId" = ${conversation.id} AND "isInternalNote" = FALSE AND text <> ''
      ORDER BY "createdAt" DESC LIMIT ${HISTORY_LIMIT}
    `,
    sql<Array<{ category: string; question: string; answer: string }>>`
      SELECT category, question, answer FROM knowledge_base
      WHERE "isActive" = TRUE AND language::text = ${language}
        AND ("courseId" IS NULL OR "courseId" = ${conversation.courseId ?? null})
        AND ("branchId" IS NULL OR "branchId" = ${conversation.branchId ?? null})
      ORDER BY "sortOrder" ASC, "createdAt" ASC LIMIT 40
    `,
    sql<Array<{ name: string; direction: string | null; enrolledCount: number | null; capacity: number | null; orgName: string }>>`
      SELECT g.name, g.direction, g."enrolledCount", g.capacity, o.name AS "orgName"
      FROM oqu_groups g
      JOIN oqu_organizations o ON o.id = g."organizationId"
      WHERE o."isActive" = TRUE
      ORDER BY o.name ASC, g.name ASC
      LIMIT 30
    `.catch(() => []),
    sql<CatalogBranch[]>`
      SELECT id, name, address FROM branches WHERE "isActive" = TRUE ORDER BY "sortOrder" ASC, name ASC LIMIT 20
    `.catch(() => [] as CatalogBranch[]),
    sql<CatalogCourse[]>`
      SELECT id, title, "ageFrom", "ageTo" FROM courses WHERE "isActive" = TRUE ORDER BY "sortOrder" ASC, title ASC LIMIT 30
    `.catch(() => [] as CatalogCourse[]),
  ]);

  const ranked = rankKnowledge(knowledge, text).slice(0, 10);
  const knowledgeText = ranked
    .map((entry) => `[${entry.category}] Вопрос: ${entry.question}\nОтвет: ${entry.answer}`)
    .join('\n\n');
  const oquSummary = oquGroups.length
    ? oquGroups
        .map(
          (g) =>
            `${g.orgName}: ${g.name} (${g.direction || 'Английский язык'}) — учеников: ${g.enrolledCount ?? 0}${g.capacity ? `/${g.capacity}` : ''}`,
        )
        .join('; ')
    : 'Синхронизированные группы: Степной-4 (Группа 1..5, special — Английский; Coding 1 — Программирование), Карбышева (Stars 1, Stars 2 — Английский; Cyber coding 1 — Программирование).';
  const recent = [...messages].reverse();
  // The inbound message being answered is the newest row; look at our replies before it.
  const lastOutbound = messages.find((message) => message.direction === 'OUTBOUND');
  const hoursSinceOurLast = lastOutbound?.createdAt
    ? (Date.now() - new Date(lastOutbound.createdAt).getTime()) / 3_600_000
    : Infinity;
  const mayGreet = hoursSinceOurLast >= GREETING_GAP_HOURS;
  const knownAge = conversation.leadChildAge ? `${conversation.leadChildAge} лет` : null;
  const childNameKnown = conversation.leadChildName && !/^(ребён|ребен|бала|—|-|\?)/i.test(String(conversation.leadChildName))
    ? String(conversation.leadChildName)
    : null;
  const paymentKnown = conversation.leadPaymentPath === 'PAID'
    ? 'платно (20 000 ₸/мес)'
    : conversation.leadPaymentPath === 'VOUCHER'
      ? 'по ваучеру OQU'
      : null;
  const facts: Array<[string, string | null]> = [
    ['Направление', conversation.courseTitle ? String(conversation.courseTitle) : null],
    ['Возраст ребёнка', knownAge],
    ['Имя ребёнка', childNameKnown],
    ['Филиал', conversation.branchName ? `${conversation.branchName}${conversation.branchAddress ? ` (${conversation.branchAddress})` : ''}` : null],
    ['Оплата', paymentKnown],
  ];
  const knownLines = facts.filter(([, value]) => value).map(([label, value]) => `- ${label}: ${value}`);
  const missing = facts.filter(([, value]) => !value).map(([label]) => label.toLowerCase());
  const catalogText = [
    branchRows.length
      ? `Филиалы (id → название, адрес):\n${branchRows.map((b) => `${b.id} → ${b.name}${b.address ? `, ${b.address}` : ''}`).join('\n')}`
      : '',
    courseRows.length
      ? `Направления (id → название, возраст):\n${courseRows.map((c) => `${c.id} → ${c.title}${c.ageFrom || c.ageTo ? ` (${c.ageFrom ?? '?'}–${c.ageTo ?? '?'} лет)` : ''}`).join('\n')}`
      : '',
  ].filter(Boolean).join('\n\n');

  const reminderBlock = reminder
    ? reminderPromptBlock(reminder, String(settings?.oquParentInstructions ?? ''))
    : '';
  const sales = !reminder;

  const systemPrompt = language === 'KK'
    ? (settings?.systemPromptKk || settings?.systemPromptRu || DEFAULT_SYSTEM_PROMPT_KK)
    : (settings?.systemPromptRu || DEFAULT_SYSTEM_PROMPT_RU);

  const system = [
    systemPrompt,
    'Стиль: тепло, по-человечески, коротко и понятно. 1–3 предложения. Без markdown.',
    mayGreet
      ? 'Это начало диалога (или долгий перерыв): можно один раз коротко поздороваться.'
      : 'Диалог уже идёт: НЕ здоровайся и не начинай с «Здравствуйте»/«Привет» — сразу отвечай по сути.',
    'Не повторяй то, что уже писал в этом диалоге (цены, условия, вопросы). Не начинай ответ с «Продолжаем», «Итак» и других шаблонов.',
    'Перед ответом перечитай всю переписку: если родитель уже назвал что-то (филиал, направление, возраст, имя, способ оплаты) — считай это известным, подтверди коротко и НИКОГДА не спрашивай снова. Короткий ответ вроде «Карбышева 15» или «давай» — это ответ на твой последний вопрос.',
    'Отвечай именно на последнее сообщение родителя. Если он недоволен или поправляет тебя — коротко извинись один раз и исправься.',
    'Задавай не больше одного вопроса за сообщение, только про то, чего ещё не хватает.',
    reminderBlock,
    sales ? `ЧТО УЖЕ ИЗВЕСТНО О ЗАЯВКЕ:\n${knownLines.length ? knownLines.join('\n') : '- пока ничего'}` : '',
    !sales ? '' : missing.length
      ? `ЧЕГО НЕ ХВАТАЕТ (спрашивай по одному, если родитель ещё не сказал в переписке): ${missing.join(', ')}.`
      : 'Все данные собраны.',
    !sales ? '' : 'СЛЕДУЮЩИЙ ШАГ, когда направление, возраст, филиал и способ оплаты известны: предложи записать на первое занятие — спроси удобные дни и время. Когда родитель назвал время — поблагодари и скажи, что менеджер подтвердит расписание и пришлёт детали оплаты (для ваучера — подскажет по шагам OQU). Укажи "readyForManager":true.',
    'В extracted верни то, что родитель назвал в переписке: childAge, childName, branchId и courseId — СТРОГО id из блока КАТАЛОГ (или null, если не уверен).',
    catalogText ? `КАТАЛОГ:\n${catalogText}` : '',
    'Ответь СТРОГО одним JSON-объектом:',
    '{"reply":"текст ответа родителю","intent":"greeting|consult|paid|voucher|refuse|handoff|other","nextStatus":"CONSULTATION|AWAITING_PAYMENT|AWAITING_VOUCHER|REJECTED|null","paymentPath":"UNKNOWN|PAID|VOUCHER|null","handoff":false,"handoffReason":"client_request|complaint|payment|unsure|null","summary":"одно предложение для менеджера: что хочет клиент","confident":true,"doNotContact":false,"lostReasonCode":"EXPLICIT_REFUSAL|NO_RESPONSE_72H|OTHER|null","readyForManager":false,"campaignDone":false,"extracted":{"childAge":null,"childName":null,"programInterest":null,"branchId":null,"courseId":null}}',
    reminder ? 'В ответе на напоминание: nextStatus=null, paymentPath=null, readyForManager=false.' : '',
    'ПЕРЕДАЧА МЕНЕДЖЕРУ: handoff=true (и handoffReason), если: родитель просит человека/менеджера (client_request); недоволен, жалуется или хочет вернуть деньги (complaint); вопрос об оплате, договоре, скидке, рассрочке или проблеме с платежом, который нельзя решить по БАЗЕ ЗНАНИЙ (payment); ты не знаешь точного ответа или не уверен (unsure, confident=false). Не выдумывай факты. При handoff=true reply можно оставить пустым — клиенту сообщат, что подключится менеджер. В summary кратко опиши, что хочет клиент.',
    'ЦЕНА: платно 20 000 ₸/мес за 1 ребёнка (все направления); ваучер OQU (oqu-qosymsha.edu.kz) — бесплатно (0 ₸) на Английский язык и Программирование. Называй сразу, не откладывай.',
    'Если факта нет в базе и ответ важен для родителя — передай менеджеру (handoff=true, handoffReason="unsure").',
    sales ? 'Канбан: NEW/FIRST_CONTACT → CONSULTATION при старте диалога.' : '',
    sales ? 'Платное → AWAITING_PAYMENT+PAID; ваучер/OQU → AWAITING_VOUCHER+VOUCHER; отказ → REJECTED. Никогда ENROLLED.' : '',
    `Текущий лид: status=${conversation.leadStatus ?? 'n/a'}, paymentPath=${conversation.leadPaymentPath ?? 'UNKNOWN'}, childAge=${conversation.leadChildAge ?? 'n/a'}.`,
    `ГРУППЫ OQU:\n${oquSummary}`,
    `БАЗА ЗНАНИЙ:\n${knowledgeText || '(пусто — цена всё равно 20 000 ₸/мес или бесплатно по ваучеру)'}`,
  ].filter(Boolean).join('\n\n');

  const timeoutMs = Math.min(Number(env.AI_TIMEOUT_MS) || 25_000, 25_000);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let action: AiAction | null = null;
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        ...chatCompletionOptions(
          model,
          // Reasoning tokens count toward this budget, so leave room beyond the short reply.
          /gpt-([5-9]|\d{2,})|gpt-.*luna|gpt-.*sol|gpt-.*terra|^o[0-9]/i.test(model) ? 2500 : 400,
          Math.min(Number(settings?.temperature) || 0.45, 0.6),
          (env.AI_REASONING_EFFORT || 'low').trim(),
        ),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          ...recent.map((message) => ({
            role: message.direction === 'INBOUND' ? 'user' : 'assistant',
            content: String(message.text),
          })),
        ],
      }),
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } }
      | null;
    if (response.ok) {
      action = parseAiAction(payload?.choices?.[0]?.message?.content?.trim() || '');
    }
  } catch {
    action = null;
  } finally {
    clearTimeout(timeout);
  }

  if (action && (action as AiAction & { confident?: unknown }).confident === false) {
    action.handoff = true;
    action.handoffReason = action.handoffReason || 'unsure';
  }

  // Lead facts are worth keeping even when the chat goes to a manager.
  if (action) {
    if (action.paymentPath === 'VOUCHER' && action.nextStatus === 'AWAITING_PAYMENT') {
      action.nextStatus = 'AWAITING_VOUCHER';
    }
    if (conversation.leadPaymentPath === 'VOUCHER' && action.nextStatus === 'AWAITING_PAYMENT') {
      action.nextStatus = 'AWAITING_VOUCHER';
      action.paymentPath = 'VOUCHER';
    }
  }

  if (action && reminder) {
    // Replies to reminders never move the sales Kanban.
    action.nextStatus = null;
    action.paymentPath = null;
    action.readyForManager = false;
    if (action.campaignDone === true && !action.handoff) {
      await markReplyDone(env, sql, reminder).catch(() => undefined);
    }
  }

  const leadStatus = (conversation.leadStatus as LeadStatus | null) ?? null;
  if (action && !reminder && conversation.leadId && (leadStatus === 'NEW' || leadStatus === 'FIRST_CONTACT')) {
    if (action.nextStatus !== 'REJECTED') action.nextStatus = 'CONSULTATION';
    if (!action.intent || action.intent === 'other') action.intent = 'consult';
  }

  if (action && conversation.leadId) {
    await applyLeadActions(sql, conversation.leadId, action, leadStatus);
    await saveExtractedFacts(sql, conversation.leadId, action, {
      branchIds: new Set(branchRows.map((b) => b.id)),
      courseIds: new Set(courseRows.map((c) => c.id)),
      hasNextAction: Boolean(conversation.leadNextActionAt),
    });
  }

  // The AI could not answer (model down / empty reply): a manager takes over.
  if (!action || (!action.reply?.trim() && !action.handoff)) {
    await handOff('ai_failed');
    return;
  }

  if (reminderDone && action.handoff && action.handoffReason !== 'payment' && action.reply?.trim()
    && !/менеджер|оператор|человек|адам/i.test(text)) {
    action.handoff = false;
  }

  if (action.handoff || action.reply.includes('[[HANDOFF]]')) {
    const allowed: HandoffReasonCode[] = ['client_request', 'complaint', 'payment', 'unsure'];
    const reason = allowed.includes(action.handoffReason as HandoffReasonCode)
      ? action.handoffReason as HandoffReasonCode
      : 'unsure';
    await handOff(reason, action.summary ?? null);
    return;
  }

  const replyText = stripFillerOpener(mayGreet ? action.reply : stripRepeatedGreeting(action.reply)).trim();
  await deliver(replyText);
}

type DeliverInput = {
  conversationId: string;
  channelId: string;
  channel: Row | undefined;
  externalChatId: string | null;
  replyText: string;
};

/** Store an AI reply as PENDING, show it in the CRM and send it through its channel. */
async function deliverAiReply(env: Env, sql: Sql, input: DeliverInput): Promise<void> {
  const { channel, replyText } = input;
  const messageId = makeId();
  await sql`
    INSERT INTO messages (
      id, "conversationId", "channelId", direction, type, text, status,
      "isInternalNote", "aiGenerated", "createdAt"
    ) VALUES (
      ${messageId}, ${input.conversationId}, ${input.channelId},
      'OUTBOUND'::"MessageDirection", 'TEXT'::"MessageType", ${replyText},
      'PENDING'::"MessageStatus", FALSE, TRUE, NOW()
    )
  `;
  await sql`
    UPDATE conversations SET "lastMessageAt" = NOW(), "updatedAt" = NOW()
    WHERE id = ${input.conversationId}
  `;
  await notifyMessageStored(env, sql, messageId);

  if (channel?.type === 'WHATSAPP' && channel.provider === 'baileys') {
    // The office computer picks the reply up from the outbox (it stays «в очереди» while offline).
    await notifyBridgeOutbox(env);
    return;
  }
  if (channel?.type === 'INSTAGRAM' && channel.provider === 'ig-bridge') {
    // The office computer sends it after a random 10–40 s pause (looks like a person typing).
    await notifyIgBridgeOutbox(env);
    return;
  }

  // Fast path: send immediately (skip extra queue hop) when channel supports Cloud/Bot API.
  const canDirect =
    channel
    && channel.isActive
    && channel.status === 'CONNECTED'
    && (
      (channel.type === 'WHATSAPP' && channel.provider === 'whatsapp-cloud')
      || (channel.type === 'TELEGRAM' && channel.provider === 'telegram-bot')
    );

  if (canDirect) {
    try {
      const externalChatId = input.externalChatId ?? (await sql<{ externalChatId: string }[]>`
        SELECT "externalChatId" FROM conversations WHERE id = ${input.conversationId} LIMIT 1
      `)[0]?.externalChatId;
      if (!externalChatId) throw new Error('missing externalChatId');

      let whatsappCredentials: WhatsAppCloudCredentials | null = null;
      if (channel.type === 'WHATSAPP') {
        const stored = await decryptCredentials<WhatsAppCloudCredentials>(
          env,
          channel.credentialsEncrypted,
        );
        whatsappCredentials = stored?.accessToken && stored.phoneNumberId
          ? stored
          : null;
      }

      const sent = await sendCloudMessage(
        env,
        {
          channelType: channel.type,
          externalChatId,
          text: replyText,
          messageType: 'TEXT',
          attachments: null,
        },
        fetch,
        whatsappCredentials,
      );
      await sql`
        UPDATE messages SET
          "externalId" = ${sent.externalId},
          status = 'SENT'::"MessageStatus",
          "sentAt" = NOW(),
          error = NULL
        WHERE id = ${messageId}
      `;
      await notifyMessageStatus(env, input.conversationId, messageId, 'SENT');
      return;
    } catch {
      // fall through to queue retry
    }
  }

  const queue = env.MESSAGE_SEND_QUEUE;
  if (queue) {
    try {
      await queue.send({ type: 'outbound-message', messageId });
    } catch {
      await sql`
        UPDATE messages SET status = 'FAILED'::"MessageStatus", error = 'queue_send_failed'
        WHERE id = ${messageId}
      `;
    }
  }
}
