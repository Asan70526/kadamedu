/**
 * «Рассылки»: sending, reminders and reply handling.
 *
 * Every campaign message is a normal outgoing chat message (PENDING → SENT …) tagged with
 * `broadcastRecipientId`, so it shows in «Чаты» and the parent's reply lands in the same chat.
 *
 * Number protection (WhatsApp via the office PC):
 *  - the minute cron creates at most 2 waiting WhatsApp campaign messages at a time;
 *  - the bridge gets one campaign message per random 20–60 s pause (`claimPacedBroadcastMessage`);
 *  - daily cap (replies to incoming messages do not count), 09:00–21:00 Asia/Almaty only;
 *  - several WhatsApp errors in a row stop everything until an admin resumes it;
 *  - anything more than a day late is not sent («не отправлено: устарело»).
 */
import type { Sql } from '../../db/client';
import { completeText } from '../ai/inbound-pipeline';
import { sendCloudMessage } from '../messaging/providers';
import { notifyMessageStatus, notifyMessageStored } from '../messaging/realtime-notify';
import { notifyBridgeOutbox } from '../messaging/wa-bridge';
import { getBridgeStatus, publishRealtimeEvent } from '../realtime/durable-object';
import {
  almatyDayStart,
  fallbackReminder,
  formatAmount,
  formatDate,
  formatMonth,
  isInSendingWindow,
  looksLikeReceipt,
  nextRecurringRun,
  nextWindowStart,
  OQU_URL,
  reminderFacts,
  renderTemplate,
  saysPaid,
  saysSigned,
  saysStop,
  type CampaignKind,
  type ReminderInput,
} from './core';

type Row = Record<string, any> & { id: string };

export type BroadcastSettings = {
  dailyLimit: number;
  windowStartHour: number;
  windowEndHour: number;
  minDelaySeconds: number;
  maxDelaySeconds: number;
  reminderIntervalHours: number;
  maxReminders: number;
  errorStopThreshold: number;
  nextSendAt: Date | null;
  consecutiveErrors: number;
  haltedAt: Date | null;
  haltReason: string | null;
};

const DEFAULT_SETTINGS: BroadcastSettings = {
  dailyLimit: 100,
  windowStartHour: 9,
  windowEndHour: 21,
  minDelaySeconds: 20,
  maxDelaySeconds: 60,
  reminderIntervalHours: 48,
  maxReminders: 2,
  errorStopThreshold: 3,
  nextSendAt: null,
  consecutiveErrors: 0,
  haltedAt: null,
  haltReason: null,
};

/** WhatsApp campaign messages allowed to wait in the outbox at once (keeps pause/cancel instant). */
const MAX_WAITING_WHATSAPP = 2;
/** Telegram messages per cron minute. */
const TELEGRAM_PER_TICK = 5;
const STALE_HOURS = 24;
/** Statuses where the parent still owes an answer / an action. */
const AWAITING = ['SENT', 'DELIVERED', 'READ'];
/** Statuses a reply can still change. */
const OPEN_STATUSES = ['QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED', 'PAID_PENDING', 'MANAGER', 'NO_RESPONSE'];

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

export async function loadBroadcastSettings(sql: Sql): Promise<BroadcastSettings> {
  const rows = await sql<Row[]>`SELECT * FROM broadcast_settings WHERE id = 'singleton'`;
  if (!rows[0]) {
    await sql`INSERT INTO broadcast_settings (id) VALUES ('singleton') ON CONFLICT (id) DO NOTHING`;
    return { ...DEFAULT_SETTINGS };
  }
  const row = rows[0];
  const int = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  return {
    dailyLimit: int(row.dailyLimit, 100),
    windowStartHour: int(row.windowStartHour, 9),
    windowEndHour: int(row.windowEndHour, 21),
    minDelaySeconds: int(row.minDelaySeconds, 20),
    maxDelaySeconds: int(row.maxDelaySeconds, 60),
    reminderIntervalHours: int(row.reminderIntervalHours, 48),
    maxReminders: int(row.maxReminders, 2),
    errorStopThreshold: int(row.errorStopThreshold, 3),
    nextSendAt: row.nextSendAt ? new Date(row.nextSendAt) : null,
    consecutiveErrors: int(row.consecutiveErrors, 0),
    haltedAt: row.haltedAt ? new Date(row.haltedAt) : null,
    haltReason: row.haltReason ?? null,
  };
}

export async function publishBroadcastUpdate(env: Env, payload: Record<string, unknown> = {}): Promise<void> {
  await publishRealtimeEvent(env, { type: 'inbox' }, 'broadcast.updated', payload).catch(() => undefined);
}

/** Delete campaign messages that were not handed to WhatsApp yet (pause / cancel / stop / reply). */
async function dropUnsentMessages(sql: Sql, recipientIds: string[]): Promise<string[]> {
  if (!recipientIds.length) return [];
  const rows = await sql<{ broadcastRecipientId: string }[]>`
    DELETE FROM messages
    WHERE "broadcastRecipientId" IN ${sql(recipientIds)}
      AND status = 'PENDING'::"MessageStatus"
      AND (error IS NULL OR error NOT LIKE 'bridge_sending:%')
    RETURNING "broadcastRecipientId"
  `;
  return rows.map((row) => row.broadcastRecipientId);
}

// --- recipients → chats ------------------------------------------------------------------------

type Target =
  | {
      ok: true;
      clientId: string;
      conversationId: string;
      channelId: string;
      channelType: 'WHATSAPP' | 'TELEGRAM';
      externalChatId: string;
      aiEnabled: boolean;
      optOut: boolean;
      language: 'RU' | 'KK';
    }
  | { ok: false; error: string };

/**
 * Client by phone (created if new), then the chat to write to: WhatsApp; Telegram only when the
 * parent wrote to the bot and never to WhatsApp (or WhatsApp is not connected).
 */
async function resolveTarget(sql: Sql, recipient: Row, kind: CampaignKind): Promise<Target> {
  const digits = String(recipient.phone).replace(/\D/g, '');
  if (digits.length !== 11) return { ok: false, error: 'неверный номер' };
  const givenName = String(recipient.parentName ?? '').trim();
  const clients = await sql<{ id: string; language: string; broadcastOptOut: boolean; monthlyFee: number | null }[]>`
    INSERT INTO clients (
      id, "parentName", phone, "phoneNormalized", source, "childName", "createdAt", "updatedAt"
    ) VALUES (
      ${makeId()}, ${givenName || `+${digits}`}, ${`+${digits}`}, ${digits}, 'MANUAL'::"LeadSource",
      ${recipient.childName ?? null}, NOW(), NOW()
    )
    ON CONFLICT ("phoneNormalized") DO UPDATE SET
      "parentName" = CASE
        WHEN clients."parentName" ~ '^\\+?[0-9 ()-]+$' AND ${givenName} <> '' THEN ${givenName}
        ELSE clients."parentName"
      END,
      "childName" = COALESCE(clients."childName", EXCLUDED."childName"),
      "updatedAt" = NOW()
    RETURNING id, language::text AS language, "broadcastOptOut", "monthlyFee"
  `;
  const client = clients[0];
  if (!client) return { ok: false, error: 'клиент не создан' };
  const amount = Number(recipient.vars?.amount);
  if (kind === 'PAYMENT' && client.monthlyFee === null && Number.isFinite(amount) && amount > 0) {
    await sql`UPDATE clients SET "monthlyFee" = ${Math.round(amount)} WHERE id = ${client.id} AND "monthlyFee" IS NULL`;
  }

  // «Если родитель раньше писал на казахском, язык казахский».
  let language: 'RU' | 'KK' = client.language === 'KK' ? 'KK' : 'RU';
  if (language !== 'KK') {
    const kk = await sql<{ kk: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM messages m JOIN conversations c ON c.id = m."conversationId"
        WHERE c."clientId" = ${client.id} AND m.direction = 'INBOUND'::"MessageDirection"
          AND m.text ~* '[әғқңөұүһі].*[әғқңөұүһі]'
      ) AS kk
    `;
    if (kk[0]?.kk) {
      language = 'KK';
      await sql`UPDATE clients SET language = 'KK'::"Language", "updatedAt" = NOW() WHERE id = ${client.id}`;
    }
  }

  const [whatsappChats, activeChannels, telegramChats] = await Promise.all([
    sql<Row[]>`
      SELECT c.id, c."externalChatId", c."aiEnabled", ch.id AS "channelId"
      FROM conversations c JOIN channels ch ON ch.id = c."channelId"
      WHERE c."clientId" = ${client.id} AND ch.type = 'WHATSAPP'::"ChannelType"
      ORDER BY c."lastMessageAt" DESC NULLS LAST
      LIMIT 10
    `,
    sql<Row[]>`
      SELECT id FROM channels
      WHERE provider = 'baileys' AND type = 'WHATSAPP'::"ChannelType" AND "isActive" = TRUE
      ORDER BY "updatedAt" DESC LIMIT 1
    `,
    sql<Row[]>`
      SELECT c.id, c."externalChatId", c."aiEnabled", ch.id AS "channelId"
      FROM conversations c JOIN channels ch ON ch.id = c."channelId"
      WHERE c."clientId" = ${client.id} AND ch.type = 'TELEGRAM'::"ChannelType"
        AND ch.provider = 'telegram-bot' AND ch."isActive" = TRUE
      ORDER BY c."lastMessageAt" DESC NULLS LAST
      LIMIT 1
    `,
  ]);
  const base = { ok: true as const, clientId: client.id, optOut: Boolean(client.broadcastOptOut), language };
  const whatsapp = activeChannels[0];
  const telegram = telegramChats[0];

  if (telegram && (!whatsappChats.length || !whatsapp)) {
    return {
      ...base,
      conversationId: telegram.id,
      channelId: telegram.channelId,
      channelType: 'TELEGRAM',
      externalChatId: String(telegram.externalChatId),
      aiEnabled: Boolean(telegram.aiEnabled),
    };
  }
  if (!whatsapp) return { ok: false, error: 'WhatsApp не подключён' };

  const existing = whatsappChats.find((chat) => chat.channelId === whatsapp.id);
  if (existing) {
    return {
      ...base,
      conversationId: existing.id,
      channelId: whatsapp.id,
      channelType: 'WHATSAPP',
      externalChatId: String(existing.externalChatId),
      aiEnabled: Boolean(existing.aiEnabled),
    };
  }
  const externalChatId = `${digits}@s.whatsapp.net`;
  const created = await sql<{ id: string; aiEnabled: boolean }[]>`
    INSERT INTO conversations (
      id, "channelId", "externalChatId", "clientId", subject, "aiEnabled", "aiMode",
      "lastMessageAt", "unreadCount", "createdAt", "updatedAt"
    ) VALUES (
      ${makeId()}, ${whatsapp.id}, ${externalChatId}, ${client.id}, ${givenName || `+${digits}`},
      TRUE, 'AUTO'::"AiMode", NOW(), 0, NOW(), NOW()
    )
    ON CONFLICT ("channelId", "externalChatId") DO UPDATE SET
      "clientId" = EXCLUDED."clientId", "updatedAt" = NOW()
    RETURNING id, "aiEnabled"
  `;
  return {
    ...base,
    conversationId: created[0]!.id,
    channelId: whatsapp.id,
    channelType: 'WHATSAPP',
    externalChatId,
    aiEnabled: Boolean(created[0]!.aiEnabled),
  };
}

// --- texts -------------------------------------------------------------------------------------

function recipientValues(campaign: Row, recipient: Row) {
  const vars = (recipient.vars ?? {}) as Record<string, unknown>;
  const common = (campaign.vars ?? {}) as Record<string, unknown>;
  const pick = (key: string, fallback: unknown) => {
    const own = vars[key];
    if (own !== undefined && own !== null && own !== '') return own;
    const shared = common[key];
    if (shared !== undefined && shared !== null && shared !== '') return shared;
    return fallback;
  };
  const amountRaw = pick('amount', campaign.amount);
  const amount = amountRaw === null || amountRaw === undefined || amountRaw === '' ? null : Number(amountRaw);
  return {
    name: recipient.parentName && !/^\+?\d/.test(String(recipient.parentName)) ? String(recipient.parentName) : '',
    child: recipient.childName ? String(recipient.childName) : '',
    amount: Number.isFinite(amount) ? amount : null,
    date: (pick('date', campaign.dueDate) as string | null) ?? null,
    month: (pick('month', campaign.month) as string | null) ?? null,
    link: (pick('link', campaign.link) as string | null) ?? null,
  };
}

/** The AI writes a personal reminder; the text must keep the facts, otherwise a fallback is used. */
export async function writeReminder(env: Env, sql: Sql, input: ReminderInput): Promise<string> {
  const languageName = input.language === 'KK' ? 'казахском' : 'русском';
  const task = input.kind === 'PAYMENT'
    ? 'Задача: напомнить об оплате обучения в Kadamedu. Обязательно укажи сумму и срок оплаты ровно как в фактах. Попроси после оплаты прислать чек в этот чат.'
    : `Задача: попросить подтвердить (подписать) табель посещения за указанный месяц на сайте OQU Qosymsha и дать ссылку ${OQU_URL} без изменений. Объясни, что без подтверждения оплата по ваучеру не производится.`;
  const system = [
    `Ты — вежливый администратор детского образовательного центра Kadamedu. Напиши ОДНО короткое личное сообщение родителю в WhatsApp на ${languageName} языке.`,
    task,
    input.attempt > 1
      ? `Это повторное напоминание (${input.attempt - 1}-е): очень мягко, без давления, можно коротко извиниться за беспокойство.`
      : 'Это первое сообщение: коротко поздоровайся.',
    'Правила: 2–4 предложения, тепло и по-человечески, без markdown и без кавычек, не больше одного эмодзи. Обращайся по имени, если оно известно.',
    'Не выдумывай реквизиты, скидки, рассрочки, сроки и суммы. Ничего не обещай.',
    `Сформулируй по-своему, не шаблонно (вариант ${Math.floor(Math.random() * 1000)}).`,
    'Ответь только текстом сообщения.',
  ].join('\n');
  const user = [
    `Имя родителя: ${input.parentName && !/^\+?\d/.test(input.parentName) ? input.parentName : 'неизвестно'}`,
    reminderFacts(input),
  ].join('\n');

  const text = (await completeText(env, sql, { system, user }).catch(() => null))
    ?.replace(/^["«»“”]+|["«»“”]+$/g, '')
    .replace(/\*\*/g, '')
    .trim();
  if (text && text.length >= 20 && text.length <= 900) {
    const digits = text.replace(/\D/g, '');
    const keepsFacts = input.kind === 'PAYMENT'
      ? (!input.amount || digits.includes(String(Math.round(input.amount))))
      : text.includes('oqu-qosymsha.edu.kz');
    if (keepsFacts) return text;
  }
  return fallbackReminder(input);
}

async function composeText(env: Env, sql: Sql, campaign: Row, recipient: Row, language: 'RU' | 'KK'): Promise<string> {
  const values = recipientValues(campaign, recipient);
  if (campaign.kind === 'BROADCAST') return renderTemplate(String(campaign.template ?? ''), values);
  return writeReminder(env, sql, {
    kind: campaign.kind,
    language,
    attempt: Number(recipient.attempts ?? 0) + 1,
    parentName: values.name || null,
    childName: values.child || null,
    amount: values.amount,
    dueDate: values.date,
    month: values.month,
  });
}

// --- the minute cron ---------------------------------------------------------------------------

export type BroadcastTickResult = {
  started: number;
  created: number;
  reminders: number;
  noResponse: number;
  stale: number;
};

/** Every minute: start due campaigns, queue reminders, mark stale / unanswered, send the next few. */
export async function runBroadcasts(env: Env, sql: Sql, now = new Date()): Promise<BroadcastTickResult> {
  const result: BroadcastTickResult = { started: 0, created: 0, reminders: 0, noResponse: 0, stale: 0 };
  const settings = await loadBroadcastSettings(sql);

  // 1. Start campaigns whose time has come (and the next run of monthly / weekly ones).
  const due = await sql<Row[]>`
    SELECT * FROM broadcast_campaigns
    WHERE status = 'SCHEDULED' AND "nextRunAt" IS NOT NULL AND "nextRunAt" <= ${now}
    ORDER BY "nextRunAt" ASC LIMIT 20
  `;
  for (const campaign of due) {
    const recurring = campaign.kind === 'BROADCAST' && (campaign.schedule === 'MONTHLY' || campaign.schedule === 'WEEKLY');
    const nextRunAt = recurring
      ? nextRecurringRun(campaign.schedule, Number(campaign.scheduleDay) || 1, campaign.scheduleTime, now)
      : null;
    await sql`
      UPDATE broadcast_recipients SET
        status = 'QUEUED', "dueAt" = ${now}, attempts = 0, "lastSentAt" = NULL, "lastMessageId" = NULL,
        "repliedAt" = NULL, "completedAt" = NULL, "completedById" = NULL, error = NULL, "updatedAt" = NOW()
      WHERE "campaignId" = ${campaign.id} AND status NOT IN ('REMOVED', 'OPTED_OUT')
    `;
    await sql`
      UPDATE broadcast_campaigns SET status = 'RUNNING', "lastRunAt" = ${now}, "nextRunAt" = ${nextRunAt},
        "updatedAt" = NOW()
      WHERE id = ${campaign.id}
    `;
    result.started += 1;
  }

  // 2. More than a day late → not sent («устарело»).
  const staleMessages = await sql<{ id: string; conversationId: string; broadcastRecipientId: string }[]>`
    UPDATE messages SET status = 'FAILED'::"MessageStatus", error = 'stale'
    WHERE "broadcastRecipientId" IS NOT NULL AND status = 'PENDING'::"MessageStatus"
      AND "createdAt" < ${new Date(now.getTime() - STALE_HOURS * 3_600_000)}
    RETURNING id, "conversationId", "broadcastRecipientId"
  `;
  for (const message of staleMessages) {
    await notifyMessageStatus(env, message.conversationId, message.id, 'FAILED');
  }
  const staleRecipients = await sql<{ id: string }[]>`
    UPDATE broadcast_recipients r SET status = 'STALE', error = 'не отправлено: устарело', "dueAt" = NULL,
      "updatedAt" = NOW()
    FROM broadcast_campaigns c
    WHERE c.id = r."campaignId" AND c.status = 'RUNNING' AND r.status = 'QUEUED'
      AND (
        r."dueAt" < ${new Date(now.getTime() - STALE_HOURS * 3_600_000)}
        OR r."lastMessageId" IN ${sql(staleMessages.length ? staleMessages.map((m) => m.id) : [''])}
      )
    RETURNING r.id
  `;
  result.stale = staleRecipients.length;

  // 3. Reminders for «Оплата» / «OQU»: no answer after N hours → again (max M), then «не ответил».
  //    A chat that is with a manager gets no reminders (status «у менеджера»).
  await sql`
    UPDATE broadcast_recipients r SET status = 'MANAGER', "updatedAt" = NOW()
    FROM broadcast_campaigns c, conversations co
    WHERE c.id = r."campaignId" AND co.id = r."conversationId" AND c.status = 'RUNNING'
      AND c.kind IN ('PAYMENT', 'OQU') AND r.status IN ${sql(AWAITING)} AND co."aiEnabled" = FALSE
  `;
  const reminders = await sql<{ id: string }[]>`
    UPDATE broadcast_recipients r SET status = 'QUEUED', "dueAt" = ${now}, "updatedAt" = NOW()
    FROM broadcast_campaigns c
    WHERE c.id = r."campaignId" AND c.status = 'RUNNING' AND c.kind IN ('PAYMENT', 'OQU')
      AND r.status IN ${sql(AWAITING)}
      AND r.attempts <= c."maxReminders"
      AND r."lastSentAt" <= ${now}::timestamptz - make_interval(hours => c."reminderIntervalHours")
    RETURNING r.id
  `;
  result.reminders = reminders.length;
  const noResponse = await sql<{ id: string }[]>`
    UPDATE broadcast_recipients r SET status = 'NO_RESPONSE', "updatedAt" = NOW()
    FROM broadcast_campaigns c
    WHERE c.id = r."campaignId" AND c.status = 'RUNNING' AND c.kind IN ('PAYMENT', 'OQU')
      AND r.status IN ${sql(AWAITING)}
      AND r.attempts > c."maxReminders"
      AND r."lastSentAt" <= ${now}::timestamptz - make_interval(hours => c."reminderIntervalHours")
    RETURNING r.id
  `;
  result.noResponse = noResponse.length;

  // 4. Nothing left to do → completed (monthly / weekly broadcasts wait for the next run).
  await sql`
    UPDATE broadcast_campaigns c SET
      status = CASE WHEN c.kind = 'BROADCAST' AND c.schedule IN ('MONTHLY', 'WEEKLY') AND c."nextRunAt" IS NOT NULL
        THEN 'SCHEDULED' ELSE 'COMPLETED' END,
      "updatedAt" = NOW()
    WHERE c.status = 'RUNNING' AND NOT EXISTS (
      SELECT 1 FROM broadcast_recipients r
      WHERE r."campaignId" = c.id
        AND (r.status = 'QUEUED' OR (c.kind IN ('PAYMENT', 'OQU') AND r.status IN ('SENT', 'DELIVERED', 'READ')))
    )
  `;

  // 5. Send the next few.
  const sending = await sendDueRecipients(env, sql, settings, now);
  result.created = sending;

  if (result.started || result.created || result.reminders || result.noResponse || result.stale) {
    await publishBroadcastUpdate(env, { tick: true });
  }
  return result;
}

async function sendDueRecipients(env: Env, sql: Sql, settings: BroadcastSettings, now: Date): Promise<number> {
  if (settings.haltedAt) return 0;
  if (!isInSendingWindow(now, settings.windowStartHour, settings.windowEndHour)) return 0;

  const counted = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM messages
    WHERE "broadcastRecipientId" IS NOT NULL AND "createdAt" >= ${almatyDayStart(now)}
      AND NOT (status = 'FAILED'::"MessageStatus" AND error IN ('stale', 'cancelled'))
  `;
  const remaining = settings.dailyLimit - (counted[0]?.count ?? 0);
  if (remaining <= 0) {
    // Daily cap reached: everything due moves to tomorrow morning.
    await sql`
      UPDATE broadcast_recipients r SET "dueAt" = ${nextWindowStart(now, settings.windowStartHour)}, "updatedAt" = NOW()
      FROM broadcast_campaigns c
      WHERE c.id = r."campaignId" AND c.status = 'RUNNING' AND r.status = 'QUEUED'
        AND r."dueAt" IS NOT NULL AND r."dueAt" <= ${now}
    `;
    return 0;
  }

  const bridge = await getBridgeStatus(env).catch(() => null);
  const bridgeReady = Boolean(bridge?.online && bridge.state === 'CONNECTED');
  const waiting = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM messages m JOIN channels ch ON ch.id = m."channelId"
    WHERE m."broadcastRecipientId" IS NOT NULL AND m.status = 'PENDING'::"MessageStatus"
      AND ch.type = 'WHATSAPP'::"ChannelType"
  `;
  let whatsappBudget = bridgeReady ? Math.max(0, MAX_WAITING_WHATSAPP - (waiting[0]?.count ?? 0)) : 0;
  const limit = Math.min(remaining, whatsappBudget + TELEGRAM_PER_TICK);
  if (limit <= 0) return 0;

  const claimed = await sql<Row[]>`
    WITH picked AS (
      SELECT r.id, r."dueAt" AS "previousDueAt"
      FROM broadcast_recipients r JOIN broadcast_campaigns c ON c.id = r."campaignId"
      WHERE c.status = 'RUNNING' AND r.status = 'QUEUED' AND r."dueAt" IS NOT NULL AND r."dueAt" <= ${now}
        AND (${whatsappBudget > 0} OR r."channelType" = 'TELEGRAM')
      ORDER BY r."dueAt" ASC, r."createdAt" ASC
      LIMIT ${limit}
      FOR UPDATE OF r SKIP LOCKED
    )
    UPDATE broadcast_recipients r SET "dueAt" = NULL, "updatedAt" = NOW()
    FROM picked WHERE r.id = picked.id
    RETURNING r.*, picked."previousDueAt"
  `;
  if (!claimed.length) return 0;

  const campaigns = new Map<string, Row>();
  for (const row of await sql<Row[]>`
    SELECT * FROM broadcast_campaigns WHERE id IN ${sql([...new Set(claimed.map((r) => String(r.campaignId)))])}
  `) campaigns.set(row.id, row);

  let created = 0;
  let wakeBridge = false;
  for (const recipient of claimed) {
    const campaign = campaigns.get(String(recipient.campaignId));
    if (!campaign) continue;
    const release = () => sql`
      UPDATE broadcast_recipients SET "dueAt" = ${recipient.previousDueAt}, "updatedAt" = NOW()
      WHERE id = ${recipient.id} AND status = 'QUEUED' AND "dueAt" IS NULL
    `;
    try {
      const target = await resolveTarget(sql, recipient, campaign.kind as CampaignKind);
      if (!target.ok) {
        await sql`
          UPDATE broadcast_recipients SET status = 'FAILED', error = ${target.error}, "updatedAt" = NOW()
          WHERE id = ${recipient.id}
        `;
        continue;
      }
      await sql`
        UPDATE broadcast_recipients SET "clientId" = ${target.clientId}, "conversationId" = ${target.conversationId},
          "channelType" = ${target.channelType}, "updatedAt" = NOW()
        WHERE id = ${recipient.id}
      `;
      if (target.optOut) {
        await sql`
          UPDATE broadcast_recipients SET status = 'OPTED_OUT', error = 'клиент отписался', "updatedAt" = NOW()
          WHERE id = ${recipient.id}
        `;
        continue;
      }
      if (target.channelType === 'WHATSAPP') {
        if (whatsappBudget <= 0) {
          await release();
          continue;
        }
        whatsappBudget -= 1;
      }

      const text = await composeText(env, sql, campaign, recipient, target.language);
      if (!text.trim()) {
        await sql`
          UPDATE broadcast_recipients SET status = 'FAILED', error = 'пустой текст', "updatedAt" = NOW()
          WHERE id = ${recipient.id}
        `;
        continue;
      }
      // The campaign may have been paused while the AI was writing.
      const still = await sql<{ status: string }[]>`SELECT status FROM broadcast_campaigns WHERE id = ${campaign.id}`;
      if (still[0]?.status !== 'RUNNING') {
        await release();
        continue;
      }

      const messageId = makeId();
      await sql`
        INSERT INTO messages (
          id, "conversationId", "channelId", direction, type, text, status,
          "isInternalNote", "aiGenerated", "broadcastRecipientId", "createdAt"
        ) VALUES (
          ${messageId}, ${target.conversationId}, ${target.channelId}, 'OUTBOUND'::"MessageDirection",
          'TEXT'::"MessageType", ${text}, 'PENDING'::"MessageStatus", FALSE, TRUE, ${recipient.id}, NOW()
        )
      `;
      await sql`
        UPDATE broadcast_recipients SET "lastMessageId" = ${messageId}, attempts = attempts + 1, error = NULL,
          "updatedAt" = NOW()
        WHERE id = ${recipient.id}
      `;
      await sql`
        UPDATE conversations SET "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${target.conversationId}
      `;
      await notifyMessageStored(env, sql, messageId);
      created += 1;

      if (target.channelType === 'WHATSAPP') {
        wakeBridge = true;
        continue;
      }
      try {
        const sent = await sendCloudMessage(env, {
          channelType: 'TELEGRAM',
          externalChatId: target.externalChatId,
          text,
          messageType: 'TEXT',
          attachments: null,
        });
        await sql`
          UPDATE messages SET "externalId" = ${sent.externalId}, status = 'SENT'::"MessageStatus", "sentAt" = NOW(),
            error = NULL
          WHERE id = ${messageId}
        `;
        await notifyMessageStatus(env, target.conversationId, messageId, 'SENT');
        await onBroadcastSendResult(env, sql, messageId, { ok: true });
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 200) : 'telegram_send_failed';
        await sql`
          UPDATE messages SET status = 'FAILED'::"MessageStatus", error = ${reason} WHERE id = ${messageId}
        `;
        await notifyMessageStatus(env, target.conversationId, messageId, 'FAILED');
        await onBroadcastSendResult(env, sql, messageId, { ok: false, permanent: true, error: reason, channel: 'TELEGRAM' });
      }
    } catch (error) {
      await release();
      throw error;
    }
  }
  if (wakeBridge) await notifyBridgeOutbox(env);
  return created;
}

// --- WhatsApp bridge hooks ---------------------------------------------------------------------

/**
 * Outbox: hand out at most one campaign message per random pause (20–60 s), only in the sending
 * window, never while stopped. `nextPollSeconds` tells the bridge when to ask again.
 */
export async function claimPacedBroadcastMessage(
  sql: Sql,
  now = new Date(),
): Promise<{ message: Row | null; nextPollSeconds: number | null }> {
  return sql.begin(async (tx) => {
    const t = tx as unknown as Sql;
    const rows = await t<Row[]>`SELECT * FROM broadcast_settings WHERE id = 'singleton' FOR UPDATE`;
    const settings = rows[0];
    if (!settings || settings.haltedAt) return { message: null, nextPollSeconds: null };
    if (!isInSendingWindow(now, Number(settings.windowStartHour), Number(settings.windowEndHour))) {
      return { message: null, nextPollSeconds: null };
    }
    const claimExpired = Math.floor(now.getTime() / 1000) - 120;
    const waiting = await t<{ id: string }[]>`
      SELECT m.id
      FROM messages m
      JOIN channels ch ON ch.id = m."channelId"
      JOIN broadcast_recipients r ON r.id = m."broadcastRecipientId"
      JOIN broadcast_campaigns c ON c.id = r."campaignId"
      WHERE ch.provider = 'baileys' AND ch."isActive" = TRUE
        AND m.direction = 'OUTBOUND'::"MessageDirection" AND m.status = 'PENDING'::"MessageStatus"
        AND c.status = 'RUNNING'
        AND m."createdAt" > ${new Date(now.getTime() - STALE_HOURS * 3_600_000)}
        AND (m.error IS NULL OR m.error NOT LIKE 'bridge_sending:%'
          OR split_part(m.error, ':', 2)::bigint < ${claimExpired})
      ORDER BY m."createdAt" ASC
      LIMIT 2
      FOR UPDATE OF m SKIP LOCKED
    `;
    if (!waiting.length) return { message: null, nextPollSeconds: null };
    const nextSendAt = settings.nextSendAt ? new Date(settings.nextSendAt) : null;
    if (nextSendAt && nextSendAt.getTime() > now.getTime()) {
      return { message: null, nextPollSeconds: Math.max(1, Math.ceil((nextSendAt.getTime() - now.getTime()) / 1000)) };
    }
    const min = Math.max(5, Number(settings.minDelaySeconds) || 20);
    const max = Math.max(min, Number(settings.maxDelaySeconds) || 60);
    const delay = min + Math.floor(Math.random() * (max - min + 1));
    await t`
      UPDATE broadcast_settings SET "nextSendAt" = ${new Date(now.getTime() + delay * 1000)}, "updatedAt" = NOW()
      WHERE id = 'singleton'
    `;
    const claimed = await t<Row[]>`
      UPDATE messages m SET error = ${`bridge_sending:${Math.floor(now.getTime() / 1000)}`}
      FROM conversations co
      WHERE m.id = ${waiting[0]!.id} AND co.id = m."conversationId"
      RETURNING m.id, m."conversationId", co."externalChatId", m.text, m.type::text AS type, m.attachments
    `;
    return { message: claimed[0] ?? null, nextPollSeconds: waiting.length > 1 ? delay : null };
  });
}

/** The bridge (or Telegram) reported a send result for a message; update the campaign. */
export async function onBroadcastSendResult(
  env: Env,
  sql: Sql,
  messageId: string,
  outcome: { ok: boolean; permanent?: boolean; error?: string | null; channel?: 'WHATSAPP' | 'TELEGRAM' },
): Promise<void> {
  const rows = await sql<Row[]>`
    SELECT m."broadcastRecipientId" AS "recipientId", c.kind, co."aiEnabled"
    FROM messages m
    JOIN broadcast_recipients r ON r.id = m."broadcastRecipientId"
    JOIN broadcast_campaigns c ON c.id = r."campaignId"
    LEFT JOIN conversations co ON co.id = m."conversationId"
    WHERE m.id = ${messageId}
  `;
  const row = rows[0];
  if (!row?.recipientId) return;

  if (outcome.ok) {
    const smartWithManager = row.kind !== 'BROADCAST' && row.aiEnabled === false;
    await sql`
      UPDATE broadcast_recipients SET status = ${smartWithManager ? 'MANAGER' : 'SENT'},
        "lastSentAt" = NOW(), error = NULL, "updatedAt" = NOW()
      WHERE id = ${row.recipientId} AND "lastMessageId" = ${messageId} AND status = 'QUEUED'
    `;
    if (outcome.channel !== 'TELEGRAM') {
      await sql`UPDATE broadcast_settings SET "consecutiveErrors" = 0, "updatedAt" = NOW() WHERE id = 'singleton'`;
    }
  } else {
    const reason = outcome.error === 'not_on_whatsapp'
      ? 'номер не зарегистрирован в WhatsApp'
      : (outcome.error ?? 'ошибка отправки').slice(0, 200);
    if (outcome.permanent) {
      await sql`
        UPDATE broadcast_recipients SET status = 'FAILED', error = ${reason}, "updatedAt" = NOW()
        WHERE id = ${row.recipientId} AND "lastMessageId" = ${messageId}
      `;
    }
    // A number that is not on WhatsApp is not a sign of a ban; everything else counts.
    if (outcome.channel !== 'TELEGRAM' && outcome.error !== 'not_on_whatsapp') {
      const updated = await sql<{ consecutiveErrors: number; errorStopThreshold: number; haltedAt: Date | null }[]>`
        UPDATE broadcast_settings SET "consecutiveErrors" = "consecutiveErrors" + 1, "updatedAt" = NOW()
        WHERE id = 'singleton'
        RETURNING "consecutiveErrors", "errorStopThreshold", "haltedAt"
      `;
      const state = updated[0];
      if (state && !state.haltedAt && state.consecutiveErrors >= state.errorStopThreshold) {
        const haltReason = `WhatsApp вернул ${state.consecutiveErrors} ошибки подряд. Последняя: ${reason}`;
        await sql`
          UPDATE broadcast_settings SET "haltedAt" = NOW(), "haltReason" = ${haltReason}, "updatedAt" = NOW()
          WHERE id = 'singleton'
        `;
        await publishRealtimeEvent(env, { type: 'inbox' }, 'broadcast.halted', { reason: haltReason })
          .catch(() => undefined);
      }
    }
  }
  await publishBroadcastUpdate(env, { recipientId: row.recipientId });
}

const RECEIPT_RANK: Record<string, number> = { SENT: 1, DELIVERED: 2, READ: 3 };

/** Delivered / read ticks from WhatsApp → recipient status (only while waiting for an answer). */
export async function onBroadcastReceipts(
  env: Env,
  sql: Sql,
  updates: Array<{ messageId: string; status: string }>,
): Promise<void> {
  let changed = 0;
  for (const update of updates) {
    const rank = RECEIPT_RANK[update.status];
    if (!rank || rank < 2) continue;
    const lower = Object.entries(RECEIPT_RANK).filter(([, value]) => value < rank).map(([key]) => key);
    const rows = await sql<{ id: string }[]>`
      UPDATE broadcast_recipients SET status = ${update.status}, "updatedAt" = NOW()
      WHERE "lastMessageId" = ${update.messageId} AND status IN ${sql(lower)}
      RETURNING id
    `;
    changed += rows.length;
  }
  if (changed) await publishBroadcastUpdate(env, { receipts: changed });
}

// --- replies -----------------------------------------------------------------------------------

export type BroadcastReplyContext = {
  recipientId: string;
  kind: 'PAYMENT' | 'OQU' | 'BROADCAST';
  status: string;
  parentName: string | null;
  childName: string | null;
  amount: number | null;
  dueDate: string | null;
  month: string | null;
  receiptSeen: boolean;
};

export type BroadcastInboundResult =
  | { type: 'stop'; inCampaign: boolean }
  | { type: 'reply'; context: BroadcastReplyContext }
  | null;

/**
 * A parent wrote to a chat: «стоп» → never include in broadcasts again; a reply to a reminder →
 * «ответил» / «оплатил, ждёт проверки» / «подтвердил» and no more reminders.
 */
export async function handleBroadcastInbound(
  env: Env,
  sql: Sql,
  input: { conversationId: string; clientId: string | null; text: string; aiEnabled: boolean },
): Promise<BroadcastInboundResult> {
  const text = input.text.trim();
  if (input.clientId && saysStop(text)) {
    await sql`
      UPDATE clients SET "broadcastOptOut" = TRUE, "broadcastOptOutAt" = NOW(), "updatedAt" = NOW()
      WHERE id = ${input.clientId} AND "broadcastOptOut" = FALSE
    `;
    const affected = await sql<{ id: string }[]>`
      UPDATE broadcast_recipients SET status = 'OPTED_OUT', error = 'клиент отписался', "dueAt" = NULL,
        "updatedAt" = NOW()
      WHERE "clientId" = ${input.clientId}
        AND status IN ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED', 'NO_RESPONSE')
      RETURNING id
    `;
    await dropUnsentMessages(sql, affected.map((row) => row.id));
    const ever = await sql<{ found: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM broadcast_recipients WHERE "clientId" = ${input.clientId}) AS found
    `;
    await publishBroadcastUpdate(env, { optOut: input.clientId });
    return { type: 'stop', inCampaign: Boolean(ever[0]?.found) };
  }

  // Every open reminder of this parent (this chat, or the same client in another campaign): one
  // answer «подписал» / «оплатил» closes them all, so no other campaign keeps reminding.
  const rows = await sql<Row[]>`
    SELECT r.*, c.kind, c.amount AS "campaignAmount", c."dueDate", c.month, c.vars AS "campaignVars"
    FROM broadcast_recipients r JOIN broadcast_campaigns c ON c.id = r."campaignId"
    WHERE (r."conversationId" = ${input.conversationId}
        OR (${input.clientId}::text IS NOT NULL AND r."clientId" = ${input.clientId}))
      AND c.status <> 'CANCELLED'
      AND r.status IN ${sql(OPEN_STATUSES)}
      AND r."lastSentAt" IS NOT NULL
      AND r."lastSentAt" > NOW() - interval '30 days'
    ORDER BY r."lastSentAt" DESC
  `;
  const recipient = rows[0];
  if (!recipient) return null;

  const nextStatus = (row: Row): string => {
    const kindOf = String(row.kind);
    const current = String(row.status);
    if (!input.aiEnabled) return 'MANAGER';
    if (kindOf === 'PAYMENT' && current !== 'PAID_PENDING' && (saysPaid(text) || looksLikeReceipt(text))) return 'PAID_PENDING';
    if (kindOf === 'OQU' && saysSigned(text)) return 'CONFIRMED';
    if (['QUEUED', 'SENT', 'DELIVERED', 'READ', 'NO_RESPONSE'].includes(current)) return 'REPLIED';
    return current;
  };
  const kind = recipient.kind as BroadcastReplyContext['kind'];
  const status = nextStatus(recipient);
  for (const row of rows) {
    const value = nextStatus(row);
    await sql`
      UPDATE broadcast_recipients SET status = ${value}, "dueAt" = NULL,
        "repliedAt" = COALESCE("repliedAt", NOW()),
        "completedAt" = CASE WHEN ${value} = 'CONFIRMED' THEN NOW() ELSE "completedAt" END,
        "updatedAt" = NOW()
      WHERE id = ${String(row.id)}
    `;
  }
  // Reminders that were about to go out are not needed any more.
  await dropUnsentMessages(sql, rows.map((row) => String(row.id)));

  const receipt = await sql<{ found: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM messages
      WHERE "conversationId" = ${input.conversationId} AND direction = 'INBOUND'::"MessageDirection"
        AND "createdAt" >= ${recipient.lastSentAt}
        AND (type::text IN ('IMAGE', 'DOCUMENT') OR text LIKE '📷 Фото%' OR text LIKE '📄 Документ%')
    ) AS found
  `;
  await publishBroadcastUpdate(env, { recipientId: recipient.id });

  const values = recipientValues(
    { id: recipient.campaignId, amount: recipient.campaignAmount, dueDate: recipient.dueDate, month: recipient.month, vars: recipient.campaignVars },
    recipient,
  );
  return {
    type: 'reply',
    context: {
      recipientId: recipient.id,
      kind,
      status,
      parentName: values.name || null,
      childName: values.child || null,
      amount: values.amount,
      dueDate: values.date,
      month: values.month,
      receiptSeen: Boolean(receipt[0]?.found),
    },
  };
}

/** The AI understood «оплатил» / «подписал» from a free-form answer. */
export async function markReplyDone(env: Env, sql: Sql, context: BroadcastReplyContext): Promise<void> {
  const status = context.kind === 'PAYMENT' ? 'PAID_PENDING' : context.kind === 'OQU' ? 'CONFIRMED' : null;
  if (!status) return;
  // The same kind of reminder in other campaigns of this parent is done too.
  await sql`
    UPDATE broadcast_recipients r SET status = ${status},
      "completedAt" = CASE WHEN ${status} = 'CONFIRMED' THEN NOW() ELSE r."completedAt" END, "updatedAt" = NOW()
    FROM broadcast_campaigns c, broadcast_recipients origin
    WHERE origin.id = ${context.recipientId}
      AND c.id = r."campaignId" AND c.kind = ${context.kind}
      AND (r.id = origin.id OR r."conversationId" = origin."conversationId"
        OR (origin."clientId" IS NOT NULL AND r."clientId" = origin."clientId"))
      AND r.status IN ('REPLIED', 'SENT', 'DELIVERED', 'READ', 'NO_RESPONSE')
  `;
  await publishBroadcastUpdate(env, { recipientId: context.recipientId });
}

/** The chat went to a manager: campaign recipients there show «у менеджера», reminders stop. */
export async function moveRecipientsToManager(sql: Sql, conversationId: string): Promise<void> {
  const rows = await sql<{ id: string }[]>`
    UPDATE broadcast_recipients r SET status = 'MANAGER', "dueAt" = NULL, "updatedAt" = NOW()
    FROM broadcast_campaigns c
    WHERE c.id = r."campaignId" AND r."conversationId" = ${conversationId}
      AND c.kind IN ('PAYMENT', 'OQU') AND c.status <> 'CANCELLED'
      AND r."lastSentAt" IS NOT NULL
      AND r.status IN ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED', 'NO_RESPONSE')
    RETURNING r.id
  `;
  await dropUnsentMessages(sql, rows.map((row) => row.id));
}

/** Prompt block for the AI when the parent answers a reminder. */
export function reminderPromptBlock(context: BroadcastReplyContext, oquInstructions: string): string {
  if (context.kind === 'PAYMENT') {
    return [
      `КОНТЕКСТ: родителю отправлено напоминание об оплате обучения в Kadamedu${context.childName ? ` (ребёнок: ${context.childName})` : ''}: сумма ${formatAmount(context.amount) || 'не указана'}, срок — до ${formatDate(context.dueDate) || 'не указан'}.`,
      'Ты помогаешь только с этим напоминанием: не предлагай запись на занятия и не спрашивай возраст, филиал или направление.',
      context.status === 'PAID_PENDING'
        ? `Родитель сообщил об оплате. Поблагодари. ${context.receiptSeen ? 'Чек уже прислан — скажи, что менеджер проверит оплату.' : 'Чек ещё не прислан — вежливо попроси прислать фото или скриншот чека в этот чат.'}`
        : `Если родитель пишет, что оплатил, — поблагодари и ${context.receiptSeen ? 'скажи, что менеджер проверит оплату' : 'попроси прислать чек в этот чат'}; укажи "campaignDone":true.`,
      'НИКОГДА не меняй сумму и срок, не обещай скидку, рассрочку или отсрочку. Если родитель просит отсрочку, скидку, рассрочку, спорит о сумме, недоволен или просит человека — handoff=true (handoffReason: payment, complaint или client_request).',
      'Реквизиты и способы оплаты бери только из БАЗЫ ЗНАНИЙ; если там их нет — handoff=true, handoffReason="unsure".',
    ].join('\n');
  }
  if (context.kind === 'OQU') {
    return [
      `КОНТЕКСТ: родителю отправлена просьба подтвердить табель посещения за ${formatMonth(context.month) || 'прошлый месяц'}${context.childName ? ` (ребёнок: ${context.childName})` : ''} на сайте OQU Qosymsha ${OQU_URL}. Без подтверждения оплата по ваучеру не производится.`,
      'Ты помогаешь только с этим: не предлагай запись на занятия и не спрашивай возраст, филиал или направление.',
      context.status === 'CONFIRMED'
        ? 'Родитель сообщил, что подтвердил табель. Коротко и тепло поблагодари. Если он недоволен повторными напоминаниями — извинись и скажи, что больше напоминать не будем. handoff=false.'
        : 'Если родитель пишет, что подписал или подтвердил, — коротко поблагодари и укажи "campaignDone":true.',
      'На вопросы (как войти, где подписать, не вижу табель, забыл пароль) отвечай просто и коротко, строго по ИНСТРУКЦИИ ПО OQU. Если в инструкции нет ответа — handoff=true, handoffReason="unsure".',
      `ИНСТРУКЦИЯ ПО OQU:\n${oquInstructions.trim() || '(инструкция не заполнена — на вопросы о входе и подписи передавай менеджеру)'}`,
    ].join('\n');
  }
  return '';
}

// --- campaign controls -------------------------------------------------------------------------

export async function pauseCampaign(env: Env, sql: Sql, campaignId: string): Promise<boolean> {
  const rows = await sql<{ id: string }[]>`
    UPDATE broadcast_campaigns SET status = 'PAUSED', "updatedAt" = NOW()
    WHERE id = ${campaignId} AND status IN ('RUNNING', 'SCHEDULED')
    RETURNING id
  `;
  if (!rows[0]) return false;
  const inFlight = await sql<{ id: string }[]>`
    SELECT id FROM broadcast_recipients WHERE "campaignId" = ${campaignId} AND status = 'QUEUED' AND "dueAt" IS NULL
  `;
  const dropped = await dropUnsentMessages(sql, inFlight.map((row) => row.id));
  if (dropped.length) {
    await sql`
      UPDATE broadcast_recipients SET "dueAt" = NOW(), attempts = GREATEST(attempts - 1, 0), "updatedAt" = NOW()
      WHERE id IN ${sql(dropped)}
    `;
  }
  await publishBroadcastUpdate(env, { campaignId });
  return true;
}

export async function resumeCampaign(env: Env, sql: Sql, campaignId: string): Promise<boolean> {
  const rows = await sql<{ id: string }[]>`
    UPDATE broadcast_campaigns SET
      status = CASE WHEN "lastRunAt" IS NULL THEN 'SCHEDULED' ELSE 'RUNNING' END,
      "nextRunAt" = CASE WHEN "lastRunAt" IS NULL AND ("nextRunAt" IS NULL OR "nextRunAt" < NOW()) THEN NOW()
        ELSE "nextRunAt" END,
      "updatedAt" = NOW()
    WHERE id = ${campaignId} AND status = 'PAUSED'
    RETURNING id
  `;
  if (!rows[0]) return false;
  // Waiting recipients go now (not «устарело» because of the pause).
  await sql`
    UPDATE broadcast_recipients SET "dueAt" = NOW(), "updatedAt" = NOW()
    WHERE "campaignId" = ${campaignId} AND status = 'QUEUED' AND "dueAt" IS NOT NULL
  `;
  await publishBroadcastUpdate(env, { campaignId });
  return true;
}

export async function cancelCampaign(env: Env, sql: Sql, campaignId: string): Promise<boolean> {
  const rows = await sql<{ id: string }[]>`
    UPDATE broadcast_campaigns SET status = 'CANCELLED', "cancelledAt" = NOW(), "nextRunAt" = NULL, "updatedAt" = NOW()
    WHERE id = ${campaignId} AND status IN ('RUNNING', 'SCHEDULED', 'PAUSED')
    RETURNING id
  `;
  if (!rows[0]) return false;
  const queued = await sql<{ id: string }[]>`
    UPDATE broadcast_recipients SET "dueAt" = NULL, "updatedAt" = NOW()
    WHERE "campaignId" = ${campaignId} AND status = 'QUEUED'
    RETURNING id
  `;
  await dropUnsentMessages(sql, queued.map((row) => row.id));
  await publishBroadcastUpdate(env, { campaignId });
  return true;
}

/** «Убрать из кампании»: no more messages to this person in this campaign. */
export async function removeRecipient(env: Env, sql: Sql, campaignId: string, recipientId: string): Promise<boolean> {
  const rows = await sql<{ id: string }[]>`
    UPDATE broadcast_recipients SET status = 'REMOVED', "dueAt" = NULL, "updatedAt" = NOW()
    WHERE id = ${recipientId} AND "campaignId" = ${campaignId}
    RETURNING id
  `;
  if (!rows[0]) return false;
  await dropUnsentMessages(sql, [recipientId]);
  await publishBroadcastUpdate(env, { campaignId });
  return true;
}
