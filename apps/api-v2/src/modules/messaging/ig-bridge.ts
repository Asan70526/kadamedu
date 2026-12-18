/**
 * Instagram Direct through the office computer («ig-bridge», Python + instagrapi).
 *
 * Same scheme as wa-bridge: the bridge keeps a WebSocket (`/ig-bridge/socket`, through the
 * realtime Durable Object) for commands and «outbox has messages», and calls these routes with
 * `Authorization: Bearer IG_BRIDGE_SECRET` (or WA_BRIDGE_SECRET) for status, inbound messages,
 * the outbound queue and send results.
 *
 * The Instagram password is passed from the CRM to the bridge once over that socket; it is never
 * stored here (neither in the database nor in Durable Object storage).
 */
import { Hono, type Context, type Next } from 'hono';
import { z } from 'zod';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { serviceUnavailable, unauthorized, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { runInboundAiPipeline } from '../ai/inbound-pipeline';
import { handoffConversation } from '../handoff/service';
import {
  connectIgBridgeSocket,
  publishRealtimeEvent,
  saveIgBridgeState,
  type IgBridgeState,
} from '../realtime/durable-object';
import { ingestMessage, type ChannelInput, type IngestResult, type MessagingQueueBody } from './queue';
import { notifyMessageStatus, notifyMessageStored } from './realtime-notify';

export const IG_BRIDGE_PROVIDER = 'ig-bridge';

/** Inbound messages older than this (missed while the PC was off) are stored but get no AI reply. */
const AI_REPLY_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Queued replies older than this are not sent any more. */
const OUTBOX_MAX_AGE = '3 days';
const CLAIM_TIMEOUT_SECONDS = 180;
export const DEFAULT_IG_HOURLY_LIMIT = 30;

const igMessageSchema = z.object({
  id: z.string().trim().min(1).max(128),
  threadId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(64),
  username: z.string().trim().max(100).optional().nullable(),
  name: z.string().trim().max(200).optional().nullable(),
  fromMe: z.boolean(),
  text: z.string().max(20000).default(''),
  type: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO']).default('TEXT'),
  timestamp: z.number().int().positive(),
});

export const igBatchSchema = z.object({
  accountId: z.string().trim().min(1).max(64),
  username: z.string().trim().max(100).optional().nullable(),
  messages: z.array(igMessageSchema).min(1).max(200),
});

const igStatusSchema = z.object({
  state: z.enum([
    'DISCONNECTED', 'CONNECTING', 'CONNECTED', 'NEED_CODE', 'NEED_APPROVAL',
    'BLOCKED', 'SESSION_EXPIRED', 'LOGGED_OUT', 'LOGIN_FAILED',
  ]),
  username: z.string().trim().max(100).optional().nullable(),
  userId: z.string().trim().max(64).optional().nullable(),
  codeMethod: z.string().trim().max(20).optional().nullable(),
  codeHint: z.string().trim().max(100).optional().nullable(),
  approvalNumber: z.string().trim().regex(/^\d{1,3}$/).optional().nullable(),
  message: z.string().trim().max(300).optional().nullable(),
  retryAt: z.number().int().positive().optional().nullable(),
});

const outboxResultSchema = z.object({
  ok: z.boolean(),
  externalId: z.string().trim().max(128).optional().nullable(),
  error: z.string().max(500).optional().nullable(),
  retry: z.boolean().optional(),
});

const MEDIA_LABEL: Record<string, string> = {
  IMAGE: '📷 Фото',
  VIDEO: '🎬 Видео',
  AUDIO: '🎤 Голосовое сообщение',
  DOCUMENT: '📄 Документ',
};

function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let diff = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    diff |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return diff === 0;
}

function bridgeSecret(env: Env): string {
  const own = env.IG_BRIDGE_SECRET?.trim();
  return own || env.WA_BRIDGE_SECRET?.trim() || '';
}

async function bridgeAuth(c: Context<AppEnv>, next: Next) {
  const secret = bridgeSecret(c.env);
  if (!secret) throw serviceUnavailable('IG_BRIDGE_SECRET не задан');
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || !constantTimeEqual(token, secret)) throw unauthorized('Неверный ключ ig-bridge');
  await next();
}

/** Wake the Instagram bridge so it fetches the outbox now (it also checks every 20–40 s). */
export async function notifyIgBridgeOutbox(env: Env): Promise<void> {
  try {
    await publishRealtimeEvent(env, { type: 'igbridge' }, 'ig.outbox', { at: Date.now() });
  } catch {
    // The bridge polls as a fallback.
  }
}

export async function loadIgHourlyLimit(sql: Sql): Promise<number> {
  const rows = await sql<{ hourlyLimit: number }[]>`
    SELECT "hourlyLimit" FROM ig_bridge_settings WHERE id = 'default'
  `.catch(() => []);
  return rows[0]?.hourlyLimit ?? DEFAULT_IG_HOURLY_LIMIT;
}

/** Outbound Instagram messages that actually went out in the last hour (from the CRM or the phone). */
export async function countIgSentLastHour(sql: Sql): Promise<number> {
  const rows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM messages m
    JOIN channels ch ON ch.id = m."channelId"
    WHERE ch.provider = ${IG_BRIDGE_PROVIDER}
      AND m.direction = 'OUTBOUND'::"MessageDirection"
      AND m."isInternalNote" = FALSE
      AND m.status IN ('SENT'::"MessageStatus", 'DELIVERED'::"MessageStatus", 'READ'::"MessageStatus")
      AND m."sentAt" > NOW() - interval '1 hour'
  `;
  return rows[0]?.count ?? 0;
}

function channelInput(accountId: string, username?: string | null): ChannelInput {
  return {
    type: 'INSTAGRAM',
    provider: IG_BRIDGE_PROVIDER,
    externalChannelId: accountId,
    name: 'Instagram',
    accountLabel: username ? `@${username.replace(/^@/, '')}` : null,
  };
}

/** Store a batch from the bridge, show it in the CRM, hand chats answered from the phone to a manager, then let the AI reply. */
export async function processIgBridgeMessages(env: Env, sql: Sql, payload: unknown): Promise<void> {
  const parsed = igBatchSchema.safeParse(payload);
  if (!parsed.success) return;
  const channel = channelInput(parsed.data.accountId, parsed.data.username);
  const events: Array<IngestResult & { timestamp: number }> = [];

  const ordered = [...parsed.data.messages].sort((a, b) => a.timestamp - b.timestamp);
  for (const message of ordered) {
    const label = MEDIA_LABEL[message.type];
    const text = message.text.trim() || label || '';
    if (!text) continue;
    const handle = message.username?.replace(/^@/, '') || '';
    const ingested = await ingestMessage(sql, IG_BRIDGE_PROVIDER, channel, {
      externalChatId: message.threadId,
      externalMessageId: message.id,
      contactId: message.userId,
      contactName: message.fromMe ? '' : (message.name?.trim() || (handle ? `@${handle}` : `Instagram ${message.userId}`)),
      text,
      messageType: message.type,
      attachments: message.type === 'TEXT' ? [] : [{ source: 'instagram' }],
      timestamp: new Date(message.timestamp * 1000),
    }, {
      direction: message.fromMe ? 'OUTBOUND' : 'INBOUND',
      messageStatus: message.fromMe ? 'SENT' : 'DELIVERED',
      keepClientName: message.fromMe,
    });
    if (ingested) events.push({ ...ingested, timestamp: message.timestamp * 1000 });
  }

  await Promise.all(events.map((event) => notifyMessageStored(env, sql, event.messageId)));

  // A reply written in the Instagram app on the phone (not sent by the CRM — those are deduped by
  // id): the office took the chat over, the AI stops and the chat moves to «Менеджер».
  const answeredFromPhone = new Set(
    events.filter((event) => event.direction === 'OUTBOUND').map((event) => event.conversationId),
  );
  for (const conversationId of answeredFromPhone) {
    try {
      await handoffConversation(env, sql, { conversationId, reasonCode: 'manager_reply' });
    } catch {
      // The message is stored either way.
    }
  }

  // One AI reply per chat, to the newest fresh inbound message (sent by the bridge after 10–40 s).
  const latest = new Map<string, IngestResult & { timestamp: number }>();
  for (const event of events) {
    if (answeredFromPhone.has(event.conversationId)) continue;
    if (event.direction !== 'INBOUND') continue;
    if (Date.now() - event.timestamp > AI_REPLY_WINDOW_MS) continue;
    latest.set(event.conversationId, event);
  }
  for (const event of latest.values()) {
    try {
      await runInboundAiPipeline(env, sql, event);
    } catch {
      // AI failures must not fail message storage.
    }
  }
}

export function createIgBridgeRoutes() {
  const routes = new Hono<AppEnv>();
  routes.use('/ig-bridge/*', bridgeAuth);

  routes.get('/ig-bridge/socket', async (c) => {
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
      return c.json({ message: 'Требуется WebSocket upgrade' }, 426);
    }
    const response = connectIgBridgeSocket(c.env);
    if (!response) throw serviceUnavailable('Realtime не настроен');
    return response;
  });

  routes.post('/ig-bridge/status', async (c) => {
    const body = igStatusSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректный статус', body.error.flatten());
    const { state, userId } = body.data;
    const username = body.data.username?.replace(/^@/, '') || null;

    await withSql(c.env, getWaitUntil(c), async (sql) => {
      if (state === 'CONNECTED' && userId) {
        // Another account becomes a new channel; the old one stays for history.
        await sql`
          UPDATE channels SET "isActive" = FALSE, status = 'DISCONNECTED'::"ChannelStatus",
            "statusMessage" = 'replaced', "updatedAt" = NOW()
          WHERE provider = ${IG_BRIDGE_PROVIDER} AND "externalChannelId" <> ${userId} AND "isActive" = TRUE
        `;
        await sql`
          INSERT INTO channels (
            id, type, name, provider, "externalChannelId", status, "statusMessage",
            "accountLabel", "isActive", "createdAt", "updatedAt"
          ) VALUES (
            ${`c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`}, 'INSTAGRAM'::"ChannelType",
            'Instagram', ${IG_BRIDGE_PROVIDER}, ${userId}, 'CONNECTED'::"ChannelStatus", 'bridge_connected',
            ${username ? `@${username}` : null}, TRUE, NOW(), NOW()
          )
          ON CONFLICT (provider, "externalChannelId") DO UPDATE SET
            "isActive" = TRUE,
            status = 'CONNECTED'::"ChannelStatus",
            "statusMessage" = 'bridge_connected',
            "accountLabel" = COALESCE(EXCLUDED."accountLabel", channels."accountLabel"),
            "updatedAt" = NOW()
        `;
      }
      if (state === 'LOGGED_OUT') {
        await sql`
          UPDATE channels SET "isActive" = FALSE, status = 'DISCONNECTED'::"ChannelStatus",
            "statusMessage" = 'logged_out', "updatedAt" = NOW()
          WHERE provider = ${IG_BRIDGE_PROVIDER} AND "isActive" = TRUE
        `;
      }
    });

    const saved: IgBridgeState = {
      state,
      username,
      userId: userId ?? null,
      codeMethod: state === 'NEED_CODE' ? body.data.codeMethod ?? null : null,
      codeHint: state === 'NEED_CODE' ? body.data.codeHint ?? null : null,
      approvalNumber: state === 'NEED_APPROVAL' ? body.data.approvalNumber ?? null : null,
      message: body.data.message ?? null,
      retryAt: body.data.retryAt ?? null,
      updatedAt: new Date().toISOString(),
    };
    await saveIgBridgeState(c.env, saved);
    await publishRealtimeEvent(c.env, { type: 'inbox' }, 'messaging.igbridge', { ...saved, online: true })
      .catch(() => undefined);
    return c.json({ ok: true });
  });

  /** Newest Instagram message the CRM already has: after a pause the bridge continues from here. */
  routes.get('/ig-bridge/cursor', async (c) => {
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql<{ since: string | null }[]>`
      SELECT extract(epoch FROM max(m."createdAt"))::text AS since
      FROM messages m
      JOIN channels ch ON ch.id = m."channelId"
      WHERE ch.provider = ${IG_BRIDGE_PROVIDER} AND ch."isActive" = TRUE
        AND m.direction = 'INBOUND'::"MessageDirection" AND m."externalId" IS NOT NULL
        AND m."createdAt" <= NOW()
        AND ${Date.now()}::bigint > 0
    `);
    const since = rows[0]?.since ? Math.floor(Number(rows[0].since)) - 60 : null;
    return c.json({ since });
  });

  routes.post('/ig-bridge/messages', async (c) => {
    const body = igBatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректные сообщения', body.error.flatten());
    const queue = c.env.MESSAGE_WEBHOOK_QUEUE;
    if (queue) {
      await queue.send({ type: 'inbound-webhook', provider: 'ig-bridge', payload: body.data } satisfies MessagingQueueBody);
    } else {
      await withSql(c.env, getWaitUntil(c), (sql) => processIgBridgeMessages(c.env, sql, body.data));
    }
    return c.json({ ok: true, accepted: body.data.messages.length });
  });

  routes.get('/ig-bridge/outbox', async (c) => {
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      // Replies that waited more than 3 days (computer off) are not sent any more.
      const stale = await sql<{ id: string; conversationId: string }[]>`
        UPDATE messages m SET status = 'FAILED'::"MessageStatus", error = 'stale'
        FROM channels ch
        WHERE ch.id = m."channelId" AND ch.provider = ${IG_BRIDGE_PROVIDER}
          AND m.direction = 'OUTBOUND'::"MessageDirection"
          AND m.status = 'PENDING'::"MessageStatus"
          AND m."isInternalNote" = FALSE
          AND m."createdAt" <= NOW() - ${OUTBOX_MAX_AGE}::interval
        RETURNING m.id, m."conversationId"
      `;
      const hourlyLimit = await loadIgHourlyLimit(sql);
      const sentLastHour = await countIgSentLastHour(sql);
      const allowed = Math.max(0, Math.min(5, hourlyLimit - sentLastHour));
      const now = Math.floor(Date.now() / 1000);
      const rows = allowed === 0 ? [] : await sql<{
        id: string;
        threadId: string;
        text: string | null;
        aiGenerated: boolean;
        createdAt: Date;
      }[]>`
        WITH picked AS (
          SELECT m.id
          FROM messages m
          JOIN channels ch ON ch.id = m."channelId"
          WHERE ch.provider = ${IG_BRIDGE_PROVIDER}
            AND ch."isActive" = TRUE
            AND m.direction = 'OUTBOUND'::"MessageDirection"
            AND m.status = 'PENDING'::"MessageStatus"
            AND m."isInternalNote" = FALSE
            AND m."createdAt" > NOW() - ${OUTBOX_MAX_AGE}::interval
            AND (
              m.error IS NULL
              OR m.error NOT LIKE 'bridge_sending:%'
              OR split_part(m.error, ':', 2)::bigint < ${now - CLAIM_TIMEOUT_SECONDS}
            )
          ORDER BY m."createdAt" ASC
          LIMIT ${allowed}
          FOR UPDATE OF m SKIP LOCKED
        ), claimed AS (
          UPDATE messages m
          SET error = ${`bridge_sending:${now}`}
          FROM picked
          WHERE m.id = picked.id
          RETURNING m.id, m."conversationId", m.text, m."aiGenerated", m."createdAt"
        )
        SELECT claimed.id, co."externalChatId" AS "threadId", claimed.text,
          claimed."aiGenerated", claimed."createdAt"
        FROM claimed
        JOIN conversations co ON co.id = claimed."conversationId"
        ORDER BY claimed."createdAt" ASC
      `;
      return { stale, rows, hourlyLimit, sentLastHour };
    });
    await Promise.all(result.stale.map((row) => notifyMessageStatus(c.env, row.conversationId, row.id, 'FAILED')));
    return c.json({
      messages: result.rows
        .filter((row) => (row.text ?? '').trim())
        .map((row) => ({
          id: row.id,
          threadId: row.threadId,
          text: row.text,
          aiGenerated: row.aiGenerated,
          createdAt: new Date(row.createdAt).toISOString(),
        })),
      hourlyLimit: result.hourlyLimit,
      sentLastHour: result.sentLastHour,
    });
  });

  routes.post('/ig-bridge/outbox/:id', async (c) => {
    const messageId = c.req.param('id');
    const body = outboxResultSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректный результат', body.error.flatten());
    const result = body.data;
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => {
      if (result.ok) {
        return sql<{ conversationId: string }[]>`
          UPDATE messages SET status = 'SENT'::"MessageStatus", "externalId" = ${result.externalId ?? null},
            error = NULL, "sentAt" = NOW()
          WHERE id = ${messageId} AND status = 'PENDING'::"MessageStatus"
          RETURNING "conversationId"
        `;
      }
      if (result.retry === false) {
        return sql<{ conversationId: string }[]>`
          UPDATE messages SET status = 'FAILED'::"MessageStatus",
            error = ${(result.error ?? 'instagram_send_failed').slice(0, 300)}
          WHERE id = ${messageId} AND status = 'PENDING'::"MessageStatus"
          RETURNING "conversationId"
        `;
      }
      return sql<{ conversationId: string }[]>`
        UPDATE messages SET error = NULL
        WHERE id = ${messageId} AND status = 'PENDING'::"MessageStatus"
        RETURNING "conversationId"
      `;
    });
    const conversationId = rows[0]?.conversationId;
    if (conversationId && (result.ok || result.retry === false)) {
      await notifyMessageStatus(c.env, conversationId, messageId, result.ok ? 'SENT' : 'FAILED');
    }
    return c.json({ ok: true });
  });

  return routes;
}
