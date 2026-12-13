/**
 * «ИИ» / «Менеджер»: one place that moves a chat to a manager, returns it to the AI, alerts staff
 * (CRM realtime + Telegram bot) and sends reminders for chats nobody has answered.
 *
 * A chat is in the «Менеджер» tab when `conversations.aiEnabled = FALSE`; then the AI never replies.
 * `handoffAt` / `handoffReason` / `handoffSummary` describe the latest handoff.
 */
import type { Sql } from '../../db/client';
import { publishRealtimeEvent } from '../realtime/durable-object';
import { notifyMessageStored } from '../messaging/realtime-notify';
import { moveRecipientsToManager } from '../broadcasts/service';

export type HandoffReasonCode =
  | 'client_request'
  | 'complaint'
  | 'payment'
  | 'unsure'
  | 'ai_failed'
  | 'limit'
  | 'manual'
  | 'manager_reply'
  | 'takeover';

export const HANDOFF_REASON_LABEL: Record<HandoffReasonCode, string> = {
  client_request: 'клиент просит менеджера',
  complaint: 'клиент недоволен / жалоба / возврат',
  payment: 'вопрос об оплате, договоре или скидке',
  unsure: 'ИИ не уверен в ответе',
  ai_failed: 'ИИ не смог ответить',
  limit: 'достигнут лимит ответов ИИ',
  manual: 'передан вручную',
  manager_reply: 'менеджер написал клиенту',
  takeover: 'менеджер взял чат',
};

/** Short line the AI sends to the client when a manager takes over. */
export function handoffClientMessage(language: string | null | undefined): string {
  if (language === 'KK') return 'Қазір менеджерді қосамын, ол жақын арада жауап береді 🙂';
  return 'Сейчас подключу менеджера, он ответит в ближайшее время 🙂';
}

// --- detection ------------------------------------------------------------------------------

const HUMAN_REQUEST = [
  // ru
  /менеджер|оператор|администратор/i,
  /(позов|позвать|позвоните|соедин|переключ|свяжите|дайте)[а-яё]*\s+(меня\s+)?(с\s+)?(жив|человек|сотрудник|специалист|консультант)/i,
  /(поговорить|говорить|общаться|связаться)\s+с\s+(живым\s+)?(человеком|сотрудником|специалистом|консультантом)/i,
  /живо(й|го|му)\s+(человек|сотрудник|оператор)/i,
  /(ты|вы)\s+(бот|робот)(?![а-яё])/i,
  /не\s+(хочу|буду)\s+(с\s+)?(бот|робот)/i,
  // kk
  /менеджерге|операторға|адаммен\s+сөйлес|тірі\s+адам|қызметкермен|маманмен\s+сөйлес/i,
  // en
  /\b(manager|operator|human|real\s+person|live\s+agent|talk\s+to\s+(a\s+)?(person|someone|agent))\b/i,
];

const COMPLAINT = [
  /жалоб|претензи|недовол|возмущ|безобраз|ужасн|отвратительн|обман|мошенн|кошмар|разочаров/i,
  /(верн(ите|уть)|возврат)\s*(мне\s+)?(деньг|оплат|средств)/i,
  /возврат\s+(денег|средств|оплаты)|вернуть\s+деньги|refund/i,
  /шағым|наразы|ақшамды\s+қайтар|ақша(ны)?\s+қайтар/i,
  /\b(complain|complaint|refund|money\s+back|scam|terrible|awful)\b/i,
];

const PAYMENT_ESCALATION = [
  /(?<![а-яё])(договор|контракт)(а|у|ом|е|ы|ов|ами)?(?![а-яё])|келісімшарт|\bcontract\b/i,
  /скидк|жеңілдік|discount|рассрочк|бөліп\s+төле|installment/i,
  // deferral or a dispute about the amount
  /отсрочк|отсроч(ить|ьте)|перенести\s+оплат|оплач(у|ить)\s+(позже|потом|попозже|через)|кейінірек\s+төле|кейін\s+төлей|мерзімін\s+ұзарт|postpone/i,
  /(почему\s+(так\s+)?(дорого|столько|такая\s+сумма))|(сумм\S*\s+(не\s+)?(правильн|неправильн|неверн|ошиб|завышен))|не\s+соглас(ен|на|ны)\s+с\s+сумм/i,
  /(не\s+прош(ла|ёл|ел)|списал[аи]?\s+дважды|двойн\w*\s+оплат|ошибк\w*\s+(при\s+)?оплат|чек\s+не)/i,
];

export function detectHandoff(text: string, extraKeywords: string[] = []): HandoffReasonCode | null {
  const value = text.trim();
  if (!value) return null;
  const lower = value.toLowerCase();
  if (extraKeywords.some((keyword) => keyword.length > 2 && lower.includes(keyword.toLowerCase()))) {
    return 'client_request';
  }
  if (COMPLAINT.some((re) => re.test(value))) return 'complaint';
  if (HUMAN_REQUEST.some((re) => re.test(value))) return 'client_request';
  if (PAYMENT_ESCALATION.some((re) => re.test(value))) return 'payment';
  return null;
}

// --- notifications --------------------------------------------------------------------------

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function crmChatUrl(env: Env, conversationId: string): string {
  const base = (env.CRM_PUBLIC_URL || 'https://crm.kadamedu.site').replace(/\/+$/, '');
  return `${base}/?tab=wazzup&chat=${encodeURIComponent(conversationId)}`;
}

/** Send one Telegram message from the CRM bot to a staff member. Never throws. */
export async function sendStaffTelegram(
  env: Env,
  chatId: string,
  html: string,
  button?: { text: string; url: string },
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !chatId) return false;
  try {
    const response = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: html.slice(0, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

type StaffAudience = { kind: 'all' } | { kind: 'admins' } | { kind: 'user'; userId: string };

async function notifyStaff(
  env: Env,
  sql: Sql,
  audience: StaffAudience,
  html: string,
  conversationId: string,
): Promise<void> {
  const rows = await sql<{ telegramChatId: string }[]>`
    SELECT "telegramChatId" FROM users
    WHERE "isActive" = TRUE AND "telegramChatId" IS NOT NULL
      AND (
        ${audience.kind} = 'all'
        OR (${audience.kind} = 'admins' AND role = 'ADMIN'::"Role")
        OR (${audience.kind} = 'user' AND id = ${audience.kind === 'user' ? audience.userId : ''})
      )
  `.catch(() => [] as { telegramChatId: string }[]);
  await Promise.all(rows.map((row) =>
    sendStaffTelegram(env, row.telegramChatId, html, { text: 'Открыть чат в CRM', url: crmChatUrl(env, conversationId) })));
}

// --- handoff --------------------------------------------------------------------------------

type ConversationFacts = {
  id: string;
  clientId: string | null;
  leadId: string | null;
  channelId: string;
  assignedUserId: string | null;
  channelType: string;
  clientName: string | null;
  phone: string | null;
  childAge: number | null;
  childName: string | null;
  programInterest: string | null;
  courseTitle: string | null;
  branchName: string | null;
  paymentPath: string | null;
};

const CHANNEL_LABEL: Record<string, string> = { WHATSAPP: 'WhatsApp', TELEGRAM: 'Telegram', INSTAGRAM: 'Instagram' };

async function loadFacts(sql: Sql, conversationId: string): Promise<ConversationFacts | null> {
  const rows = await sql<ConversationFacts[]>`
    SELECT c.id, c."clientId", c."leadId", c."channelId", c."assignedUserId",
      ch.type::text AS "channelType",
      COALESCE(cl."parentName", c.subject) AS "clientName", cl.phone,
      l."childAge", l."childName", l."programInterest", l."paymentPath"::text AS "paymentPath",
      co.title AS "courseTitle", b.name AS "branchName"
    FROM conversations c
    JOIN channels ch ON ch.id = c."channelId"
    LEFT JOIN clients cl ON cl.id = c."clientId"
    LEFT JOIN leads l ON l.id = c."leadId"
    LEFT JOIN courses co ON co.id = l."courseId"
    LEFT JOIN branches b ON b.id = l."branchId"
    WHERE c.id = ${conversationId}
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export function buildHandoffSummary(
  facts: ConversationFacts,
  reasonCode: HandoffReasonCode,
  wants: string,
  details?: string | null,
): string {
  const client = [facts.clientName, facts.phone && facts.phone !== facts.clientName ? facts.phone : null]
    .filter(Boolean).join(', ') || 'без имени';
  const known = [
    facts.childName ? `ребёнок ${facts.childName}` : null,
    facts.childAge ? `${facts.childAge} лет` : null,
    facts.courseTitle || facts.programInterest ? `направление: ${facts.courseTitle || facts.programInterest}` : null,
    facts.branchName ? `филиал: ${facts.branchName}` : null,
    facts.paymentPath === 'VOUCHER' ? 'оплата: ваучер OQU' : facts.paymentPath === 'PAID' ? 'оплата: платно' : null,
  ].filter(Boolean);
  return [
    `🤝 Передан менеджеру: ${HANDOFF_REASON_LABEL[reasonCode]}${details ? ` (${details})` : ''}`,
    `Клиент: ${client} · ${CHANNEL_LABEL[facts.channelType] ?? facts.channelType}`,
    `Хочет: ${wants || '—'}`,
    known.length ? `Известно: ${known.join(', ')}` : null,
  ].filter(Boolean).join('\n');
}

export type HandoffInput = {
  conversationId: string;
  reasonCode: HandoffReasonCode;
  /** Free text, e.g. what the AI was unsure about. */
  details?: string | null;
  /** What the client wants, in a sentence (from the AI); falls back to the last client messages. */
  wants?: string | null;
  actorUserId?: string | null;
  /** Assign the chat to the actor (manager took it / replied). */
  assignToActor?: boolean;
};

/**
 * Move a chat to the «Менеджер» tab: autoreply off, summary note, staff alerts.
 * Returns false when the chat was already with a manager (nothing done).
 */
export async function handoffConversation(env: Env, sql: Sql, input: HandoffInput): Promise<boolean> {
  const facts = await loadFacts(sql, input.conversationId);
  if (!facts) return false;

  let wants = input.wants?.trim() || '';
  if (!wants) {
    const recent = await sql<{ text: string }[]>`
      SELECT text FROM messages
      WHERE "conversationId" = ${facts.id} AND direction = 'INBOUND'::"MessageDirection"
        AND "isInternalNote" = FALSE AND text <> ''
      ORDER BY "createdAt" DESC LIMIT 3
    `;
    wants = recent.reverse().map((row) => `«${row.text.trim().slice(0, 160)}»`).join(' ');
  }
  const summary = buildHandoffSummary(facts, input.reasonCode, wants.slice(0, 500), input.details);
  const assignee = input.assignToActor && input.actorUserId ? input.actorUserId : null;

  const managerInitiated = input.reasonCode === 'manager_reply' || input.reasonCode === 'takeover';
  const moved = await sql<{ id: string; handoffAt: Date; assignedUserId: string | null }[]>`
    UPDATE conversations SET
      "aiEnabled" = FALSE,
      "aiMode" = 'MANUAL'::"AiMode",
      status = ${managerInitiated ? 'OPEN' : 'PENDING'}::"ConversationStatus",
      "handoffAt" = NOW(),
      "handoffReason" = ${input.reasonCode},
      "handoffSummary" = ${summary},
      "managerRemindedAt" = NULL,
      "adminNotifiedAt" = NULL,
      "assignedUserId" = COALESCE(${assignee}, "assignedUserId"),
      "updatedAt" = NOW()
    WHERE id = ${facts.id} AND "aiEnabled" = TRUE
    RETURNING id, "handoffAt", "assignedUserId"
  `;
  if (!moved[0]) {
    if (assignee) {
      await sql`
        UPDATE conversations SET "assignedUserId" = COALESCE("assignedUserId", ${assignee}), "updatedAt" = NOW()
        WHERE id = ${facts.id}
      `;
    }
    return false;
  }

  // «Рассылки»: reminders stop, the recipient shows «у менеджера».
  await moveRecipientsToManager(sql, facts.id).catch(() => undefined);

  if (!managerInitiated) {
    const noteId = makeId();
    await sql`
      INSERT INTO messages (
        id, "conversationId", "channelId", direction, type, text, status,
        "isInternalNote", "senderUserId", "aiGenerated", "sentAt", "createdAt"
      ) VALUES (
        ${noteId}, ${facts.id}, ${facts.channelId}, 'OUTBOUND'::"MessageDirection", 'TEXT'::"MessageType",
        ${summary}, 'SENT'::"MessageStatus", TRUE, ${input.actorUserId ?? null}, ${!input.actorUserId}, NOW(), NOW()
      )
    `;
    await notifyMessageStored(env, sql, noteId);
  }

  if (facts.leadId) {
    await sql`UPDATE leads SET "handoffAt" = NOW(), "updatedAt" = NOW() WHERE id = ${facts.leadId}`.catch(() => undefined);
  }
  await sql`
    INSERT INTO activities (
      id, type, entity, "entityId", "actorId", "leadId", "clientId", "conversationId", message, meta, "createdAt"
    ) VALUES (
      ${makeId()}, 'AI_HANDOFF', 'Conversation', ${facts.id}, ${input.actorUserId ?? null}, ${facts.leadId},
      ${facts.clientId}, ${facts.id}, ${`Чат передан менеджеру: ${HANDOFF_REASON_LABEL[input.reasonCode]}`},
      ${JSON.stringify({ reason: input.reasonCode, details: input.details ?? null })}::jsonb, NOW()
    )
  `.catch(() => undefined);

  const row = moved[0];
  const payload = {
    id: facts.id,
    conversationId: facts.id,
    aiEnabled: false,
    aiMode: 'MANUAL',
    status: managerInitiated ? 'OPEN' : 'PENDING',
    handoffAt: row.handoffAt,
    handoffReason: input.reasonCode,
    handoffSummary: summary,
    assignedUserId: row.assignedUserId,
    clientName: facts.clientName,
    channelType: facts.channelType,
    alert: !managerInitiated,
  };
  await Promise.all([
    publishRealtimeEvent(env, { type: 'conversation', id: facts.id }, 'conversation.updated', payload).catch(() => undefined),
    publishRealtimeEvent(env, { type: 'inbox' }, 'conversation.handoff', payload).catch(() => undefined),
  ]);

  if (!managerInitiated) {
    const html = [
      '🔔 <b>Новый чат для менеджера</b>',
      `${escapeHtml(facts.clientName || facts.phone || 'Клиент')} · ${CHANNEL_LABEL[facts.channelType] ?? facts.channelType}`,
      '',
      escapeHtml(summary),
    ].join('\n');
    // A new chat for a manager goes to every manager: whoever is free answers.
    await notifyStaff(env, sql, { kind: 'all' }, html, facts.id);
  }
  return true;
}

/** «Вернуть ИИ»: autoreply back on, chat goes to the «ИИ» tab. */
export async function returnConversationToAi(env: Env, sql: Sql, conversationId: string, actorUserId: string) {
  const rows = await sql<Record<string, unknown>[]>`
    UPDATE conversations SET
      "aiEnabled" = TRUE, "aiMode" = 'AUTO'::"AiMode", status = 'OPEN'::"ConversationStatus",
      "handoffAt" = NULL, "handoffReason" = NULL, "handoffSummary" = NULL,
      "managerRemindedAt" = NULL, "adminNotifiedAt" = NULL, "updatedAt" = NOW()
    WHERE id = ${conversationId}
    RETURNING id, "aiEnabled", "aiMode"::text AS "aiMode", status::text AS status, "assignedUserId",
      "handoffAt", "handoffReason", "handoffSummary"
  `;
  await sql`
    INSERT INTO activities (id, type, entity, "entityId", "actorId", "conversationId", message, "createdAt")
    VALUES (${makeId()}, 'AI_RESUMED', 'Conversation', ${conversationId}, ${actorUserId}, ${conversationId},
      'Чат возвращён ИИ-ассистенту', NOW())
  `.catch(() => undefined);
  const row = rows[0];
  if (row) {
    await publishRealtimeEvent(env, { type: 'conversation', id: conversationId }, 'conversation.updated', row)
      .catch(() => undefined);
  }
  return row ?? null;
}

// --- reminders (cron, every minute) ---------------------------------------------------------

/**
 * When the client's oldest unanswered message (after the last human reply) arrived.
 * Human reply = outbound, not a note, not written by the AI.
 */
export const WAITING_SINCE_SQL = `(
  SELECT min(wm."createdAt") FROM messages wm
  WHERE wm."conversationId" = c.id AND wm.direction = 'INBOUND'::"MessageDirection"
    AND wm."createdAt" > COALESCE((
      SELECT max(hm."createdAt") FROM messages hm
      WHERE hm."conversationId" = c.id AND hm.direction = 'OUTBOUND'::"MessageDirection"
        AND hm."isInternalNote" = FALSE AND hm."aiGenerated" = FALSE
    ), to_timestamp(0))
)`;

export type HandoffTimings = { reminderMinutes: number; escalationMinutes: number; overdueHours: number };

export async function loadHandoffTimings(sql: Sql): Promise<HandoffTimings> {
  const rows = await sql<{ r: number | null; e: number | null; o: number | null }[]>`
    SELECT "handoffReminderMinutes" AS r, "handoffEscalationMinutes" AS e, "handoffOverdueHours" AS o
    FROM ai_settings WHERE id = 'singleton'
  `.catch(() => []);
  const row = rows[0];
  return {
    reminderMinutes: Math.max(1, Number(row?.r) || 10),
    escalationMinutes: Math.max(1, Number(row?.e) || 30),
    overdueHours: Math.max(1, Number(row?.o) || 24),
  };
}

export async function runHandoffReminders(env: Env, sql: Sql, now = new Date()): Promise<{ reminded: number; escalated: number }> {
  const timings = await loadHandoffTimings(sql);
  const rows = await sql.unsafe<{
    id: string;
    assignedUserId: string | null;
    clientName: string | null;
    channelType: string;
    handoffSummary: string | null;
    waitingSince: Date | null;
    managerRemindedAt: Date | null;
    adminNotifiedAt: Date | null;
  }[]>(`
    SELECT * FROM (
      SELECT c.id, c."assignedUserId", COALESCE(cl."parentName", c.subject) AS "clientName",
        ch.type::text AS "channelType", c."handoffSummary", c."managerRemindedAt", c."adminNotifiedAt",
        ${WAITING_SINCE_SQL} AS "waitingSince"
      FROM conversations c
      JOIN channels ch ON ch.id = c."channelId"
      LEFT JOIN clients cl ON cl.id = c."clientId"
      WHERE c."aiEnabled" = FALSE AND c."handoffAt" IS NOT NULL
        AND c.status <> 'CLOSED'::"ConversationStatus"
    ) w
    WHERE w."waitingSince" IS NOT NULL AND w."waitingSince" > NOW() - interval '7 days'
  `);

  let reminded = 0;
  let escalated = 0;
  for (const row of rows) {
    const since = row.waitingSince ? new Date(row.waitingSince) : null;
    if (!since) continue;
    const waitedMin = (now.getTime() - since.getTime()) / 60_000;
    const name = escapeHtml(row.clientName || 'Клиент');
    const channel = CHANNEL_LABEL[row.channelType] ?? row.channelType;

    const remindedThisEpisode = row.managerRemindedAt && new Date(row.managerRemindedAt) >= since;
    if (!remindedThisEpisode && waitedMin >= timings.reminderMinutes) {
      await sql`UPDATE conversations SET "managerRemindedAt" = NOW() WHERE id = ${row.id}`;
      await notifyStaff(
        env, sql,
        row.assignedUserId ? { kind: 'user', userId: row.assignedUserId } : { kind: 'all' },
        `⏰ <b>Клиент ждёт ответа ${Math.round(waitedMin)} мин</b>\n${name} · ${channel}${row.handoffSummary ? `\n\n${escapeHtml(row.handoffSummary)}` : ''}`,
        row.id,
      );
      await publishRealtimeEvent(env, { type: 'inbox' }, 'conversation.reminder', {
        conversationId: row.id, clientName: row.clientName, channelType: row.channelType, minutes: Math.round(waitedMin),
      }).catch(() => undefined);
      reminded += 1;
    }

    const escalatedThisEpisode = row.adminNotifiedAt && new Date(row.adminNotifiedAt) >= since;
    if (!escalatedThisEpisode && waitedMin >= timings.escalationMinutes) {
      await sql`UPDATE conversations SET "adminNotifiedAt" = NOW() WHERE id = ${row.id}`;
      await notifyStaff(
        env, sql, { kind: 'admins' },
        `🚨 <b>Менеджер не ответил клиенту ${Math.round(waitedMin)} мин</b>\n${name} · ${channel}${row.handoffSummary ? `\n\n${escapeHtml(row.handoffSummary)}` : ''}`,
        row.id,
      );
      escalated += 1;
    }
  }
  return { reminded, escalated };
}

// --- Telegram linking for staff -------------------------------------------------------------

/**
 * Handle `/start link_<code>` from the bot chat: link that Telegram chat to the CRM user.
 * Returns true when the message was a staff message and must not become a client chat.
 */
export async function handleStaffTelegramMessage(
  env: Env,
  sql: Sql,
  chatId: string,
  text: string,
): Promise<boolean> {
  const match = text.trim().match(/^\/start\s+link_([A-Za-z0-9_-]{8,64})$/);
  if (match) {
    const code = match[1]!;
    const users = await sql<{ id: string; name: string }[]>`
      SELECT id, name FROM users
      WHERE "telegramLinkCode" = ${code} AND "telegramLinkExpiresAt" > NOW() AND "isActive" = TRUE
      LIMIT 1
    `;
    const user = users[0];
    if (!user) {
      await sendStaffTelegram(env, chatId, 'Ссылка устарела. Откройте CRM → профиль → «Подключить уведомления» ещё раз.');
      return true;
    }
    await sql`UPDATE users SET "telegramChatId" = NULL WHERE "telegramChatId" = ${chatId} AND id <> ${user.id}`;
    await sql`
      UPDATE users SET "telegramChatId" = ${chatId}, "telegramLinkCode" = NULL, "telegramLinkExpiresAt" = NULL,
        "updatedAt" = NOW()
      WHERE id = ${user.id}
    `;
    await sendStaffTelegram(
      env, chatId,
      `✅ Уведомления CRM подключены, ${escapeHtml(user.name)}.\nСюда будут приходить чаты, которым нужен менеджер.`,
    );
    return true;
  }
  const staff = await sql<{ id: string }[]>`SELECT id FROM users WHERE "telegramChatId" = ${chatId} LIMIT 1`;
  return Boolean(staff[0]);
}
