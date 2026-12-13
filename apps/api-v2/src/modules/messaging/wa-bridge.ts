/**
 * WhatsApp through the office computer («wa-bridge», Baileys).
 *
 * The bridge holds the WhatsApp session on a Windows PC and talks to this API only:
 *  - a WebSocket (`/wa-bridge/socket`) through the realtime Durable Object, used to wake it up
 *    when a reply is queued and to pass commands (start / relogin / logout);
 *  - HTTPS calls with `Authorization: Bearer WA_BRIDGE_SECRET` for status, inbound messages,
 *    the outbound queue and delivery receipts.
 * Messages queued while the computer is off stay PENDING and go out when it comes back.
 */
import { Hono, type Context, type Next } from 'hono';
import { z } from 'zod';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { serviceUnavailable, unauthorized, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { runInboundAiPipeline } from '../ai/inbound-pipeline';
import {
  connectBridgeSocket,
  publishRealtimeEvent,
  saveBridgeState,
} from '../realtime/durable-object';
import { ingestMessage, type ChannelInput, type IngestResult, type MessagingQueueBody } from './queue';
import { notifyMessageStatus, notifyMessageStored } from './realtime-notify';
import {
  claimPacedBroadcastMessage,
  onBroadcastReceipts,
  onBroadcastSendResult,
} from '../broadcasts/service';

export const BRIDGE_PROVIDER = 'baileys';

/** Inbound messages older than this (missed while the PC was off) are stored but get no AI reply. */
const AI_REPLY_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Queued replies older than this are not sent any more (stale after a long outage). */
const OUTBOX_MAX_AGE = '3 days';
/** A claimed outbox message is handed out again if the bridge did not report back in time. */
const CLAIM_TIMEOUT_SECONDS = 120;

const bridgeMessageSchema = z.object({
  id: z.string().trim().min(1).max(128),
  chatJid: z.string().trim().min(3).max(128),
  phone: z.string().trim().max(32).optional().nullable(),
  name: z.string().trim().max(200).optional().nullable(),
  fromMe: z.boolean(),
  text: z.string().max(20000).default(''),
  type: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO']).default('TEXT'),
  fileName: z.string().max(300).optional().nullable(),
  mimeType: z.string().max(120).optional().nullable(),
  timestamp: z.number().int().positive(),
});

const bridgeBatchSchema = z.object({
  channelJid: z.string().trim().min(3).max(128),
  messages: z.array(bridgeMessageSchema).min(1).max(200),
});

const bridgeStatusSchema = z.object({
  state: z.enum(['QR', 'CONNECTING', 'CONNECTED', 'DISCONNECTED', 'LOGGED_OUT']),
  qrDataUrl: z.string().max(40000).optional().nullable(),
  jid: z.string().trim().max(128).optional().nullable(),
  phone: z.string().trim().max(32).optional().nullable(),
  name: z.string().trim().max(200).optional().nullable(),
});

const outboxResultSchema = z.object({
  ok: z.boolean(),
  externalId: z.string().trim().max(128).optional().nullable(),
  error: z.string().max(500).optional().nullable(),
  /** false = give up (FAILED); true/omitted = try again later. */
  retry: z.boolean().optional(),
});

const receiptsSchema = z.object({
  updates: z.array(z.object({
    id: z.string().trim().min(1).max(128),
    status: z.enum(['SENT', 'DELIVERED', 'READ', 'FAILED']),
  })).min(1).max(500),
});

function digits(value?: string | null): string {
  return (value ?? '').replace(/\D/g, '');
}

function phoneFromJid(jid: string): string {
  return jid.endsWith('@s.whatsapp.net') ? digits(jid.split('@')[0]) : '';
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let diff = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    diff |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return diff === 0;
}

async function bridgeAuth(c: Context<AppEnv>, next: Next) {
  const secret = c.env.WA_BRIDGE_SECRET?.trim();
  if (!secret) throw serviceUnavailable('WA_BRIDGE_SECRET не задан');
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || !constantTimeEqual(token, secret)) throw unauthorized('Неверный ключ wa-bridge');
  await next();
}

/** Wake the bridge so it fetches the outbox now (it also polls every few seconds). */
export async function notifyBridgeOutbox(env: Env): Promise<void> {
  try {
    await publishRealtimeEvent(env, { type: 'bridge' }, 'wa.outbox', { at: Date.now() });
  } catch {
    // The bridge polls as a fallback.
  }
}

function channelInput(channelJid: string): ChannelInput {
  const phone = phoneFromJid(channelJid);
  return {
    type: 'WHATSAPP',
    provider: BRIDGE_PROVIDER,
    externalChannelId: channelJid,
    name: 'WhatsApp',
    accountLabel: phone ? `+${phone}` : null,
  };
}

const MEDIA_LABEL: Record<string, string> = {
  IMAGE: '📷 Фото',
  VIDEO: '🎬 Видео',
  AUDIO: '🎤 Голосовое сообщение',
  DOCUMENT: '📄 Документ',
};

/** Queue consumer: store a batch from the bridge, push it to open CRM tabs, then let the AI reply. */
export async function processBridgeMessages(env: Env, sql: Sql, payload: unknown): Promise<void> {
  const parsed = bridgeBatchSchema.safeParse(payload);
  if (!parsed.success) return;
  const channel = channelInput(parsed.data.channelJid);
  const events: Array<IngestResult & { timestamp: number }> = [];

  const ordered = [...parsed.data.messages].sort((a, b) => a.timestamp - b.timestamp);
  for (const message of ordered) {
    const phone = digits(message.phone) || phoneFromJid(message.chatJid);
    const mediaLabel = MEDIA_LABEL[message.type];
    const text = message.text.trim()
      || (mediaLabel ? `${mediaLabel}${message.fileName ? `: ${message.fileName}` : ''}` : '');
    if (!text) continue;
    const ingested = await ingestMessage(sql, BRIDGE_PROVIDER, channel, {
      externalChatId: message.chatJid,
      externalMessageId: message.id,
      contactId: phone || message.chatJid,
      contactName: message.fromMe ? '' : (message.name?.trim() || (phone ? `+${phone}` : '')),
      phone: phone || undefined,
      text,
      messageType: message.type,
      attachments: message.type === 'TEXT'
        ? []
        : [{
            ...(message.mimeType ? { mimeType: message.mimeType } : {}),
            ...(message.fileName ? { fileName: message.fileName } : {}),
          }],
      timestamp: new Date(message.timestamp * 1000),
    }, {
      direction: message.fromMe ? 'OUTBOUND' : 'INBOUND',
      messageStatus: message.fromMe ? 'SENT' : 'DELIVERED',
      // Messages the office sent from the phone must not rename the client.
      keepClientName: message.fromMe,
    });
    if (ingested) events.push({ ...ingested, timestamp: message.timestamp * 1000 });
  }

  await Promise.all(events.map((event) => notifyMessageStored(env, sql, event.messageId)));

  // One AI reply per chat: to the newest fresh inbound message (missed backlog gets one answer).
  const latest = new Map<string, IngestResult & { timestamp: number }>();
  for (const event of events) {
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

export function createWaBridgeRoutes() {
  const routes = new Hono<AppEnv>();
  routes.use('/wa-bridge/*', bridgeAuth);

  routes.get('/wa-bridge/socket', async (c) => {
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
      return c.json({ message: 'Требуется WebSocket upgrade' }, 426);
    }
    const response = connectBridgeSocket(c.env);
    if (!response) throw serviceUnavailable('Realtime не настроен');
    return response;
  });

  routes.post('/wa-bridge/status', async (c) => {
    const body = bridgeStatusSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректный статус', body.error.flatten());
    const { state, jid } = body.data;
    const phone = digits(body.data.phone) || (jid ? phoneFromJid(jid) : '');

    await withSql(c.env, getWaitUntil(c), async (sql) => {
      if (state === 'CONNECTED' && jid) {
        // A new number becomes a new channel; the old one stays for history.
        await sql`
          UPDATE channels SET "isActive" = FALSE, status = 'DISCONNECTED'::"ChannelStatus",
            "statusMessage" = 'replaced', "updatedAt" = NOW()
          WHERE provider = ${BRIDGE_PROVIDER} AND "externalChannelId" <> ${jid} AND "isActive" = TRUE
        `;
        await sql`
          INSERT INTO channels (
            id, type, name, provider, "externalChannelId", status, "statusMessage",
            "accountLabel", "isActive", "createdAt", "updatedAt"
          ) VALUES (
            ${`c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`}, 'WHATSAPP'::"ChannelType",
            'WhatsApp', ${BRIDGE_PROVIDER}, ${jid}, 'CONNECTED'::"ChannelStatus", 'bridge_connected',
            ${phone ? `+${phone}` : null}, TRUE, NOW(), NOW()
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
          WHERE provider = ${BRIDGE_PROVIDER} AND "isActive" = TRUE
        `;
      }
    });

    const saved = {
      state,
      qrDataUrl: state === 'QR' ? body.data.qrDataUrl ?? null : null,
      phone: phone ? `+${phone}` : null,
      name: body.data.name ?? null,
      updatedAt: new Date().toISOString(),
    };
    await saveBridgeState(c.env, saved);
    await publishRealtimeEvent(c.env, { type: 'inbox' }, 'messaging.bridge', { ...saved, online: true })
      .catch(() => undefined);
    return c.json({ ok: true });
  });

  routes.post('/wa-bridge/messages', async (c) => {
    const payload = await c.req.json().catch(() => null);
    const body = bridgeBatchSchema.safeParse(payload);
    if (!body.success) throw validationError('Некорректные сообщения', body.error.flatten());
    const queue = c.env.MESSAGE_WEBHOOK_QUEUE;
    if (queue) {
      await queue.send({ type: 'inbound-webhook', provider: 'baileys', payload: body.data } satisfies MessagingQueueBody);
    } else {
      await withSql(c.env, getWaitUntil(c), (sql) => processBridgeMessages(c.env, sql, body.data));
    }
    return c.json({ ok: true, accepted: body.data.messages.length });
  });

  routes.get('/wa-bridge/outbox', async (c) => {
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql<{
      id: string;
      conversationId: string;
      externalChatId: string;
      text: string | null;
      type: string;
      attachments: unknown;
    }[]>`
      WITH picked AS (
        SELECT m.id
        FROM messages m
        JOIN channels ch ON ch.id = m."channelId"
        WHERE ch.provider = ${BRIDGE_PROVIDER}
          AND ch."isActive" = TRUE
          AND m.direction = 'OUTBOUND'::"MessageDirection"
          AND m.status = 'PENDING'::"MessageStatus"
          AND m."isInternalNote" = FALSE
          -- Campaign messages go one by one with a random pause (claimPacedBroadcastMessage).
          AND m."broadcastRecipientId" IS NULL
          AND m."createdAt" > NOW() - ${OUTBOX_MAX_AGE}::interval
          AND (
            m.error IS NULL
            OR m.error NOT LIKE 'bridge_sending:%'
            OR split_part(m.error, ':', 2)::bigint < ${Math.floor(Date.now() / 1000) - CLAIM_TIMEOUT_SECONDS}
          )
        ORDER BY m."createdAt" ASC
        LIMIT 20
        FOR UPDATE OF m SKIP LOCKED
      ), claimed AS (
        UPDATE messages m
        SET error = ${`bridge_sending:${Math.floor(Date.now() / 1000)}`}
        FROM picked
        WHERE m.id = picked.id
        RETURNING m.id, m."conversationId", m.text, m.type::text AS type, m.attachments, m."createdAt"
      )
      SELECT claimed.id, claimed."conversationId", co."externalChatId", claimed.text,
        claimed.type, claimed.attachments
      FROM claimed
      JOIN conversations co ON co.id = claimed."conversationId"
      ORDER BY claimed."createdAt" ASC
    `);
    // «Рассылки»: at most one campaign message per random 20–60 s pause, 09:00–21:00 only.
    const paced = await withSql(c.env, getWaitUntil(c), (sql) => claimPacedBroadcastMessage(sql))
      .catch(() => ({ message: null, nextPollSeconds: null }));
    const messages: Array<Record<string, unknown>> = [...rows];
    if (paced.message) messages.push({ ...paced.message, paced: true });
    return c.json({ messages, nextPollSeconds: paced.nextPollSeconds });
  });

  routes.post('/wa-bridge/outbox/:id', async (c) => {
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
            error = ${(result.error ?? 'whatsapp_send_failed').slice(0, 300)}
          WHERE id = ${messageId} AND status = 'PENDING'::"MessageStatus"
          RETURNING "conversationId"
        `;
      }
      // Temporary problem: release the claim, the bridge retries on the next round.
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
    if (conversationId) {
      await withSql(c.env, getWaitUntil(c), (sql) => onBroadcastSendResult(c.env, sql, messageId, {
        ok: result.ok,
        permanent: result.retry === false,
        error: result.error ?? null,
        channel: 'WHATSAPP',
      })).catch(() => undefined);
    }
    return c.json({ ok: true });
  });

  routes.post('/wa-bridge/receipts', async (c) => {
    const body = receiptsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректные статусы', body.error.flatten());
    const rank: Record<string, number> = { SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4 };
    const changed = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const out: Array<{ id: string; conversationId: string; status: string }> = [];
      for (const update of body.data.updates) {
        const rows = await sql<{ id: string; conversationId: string }[]>`
          UPDATE messages m SET status = ${update.status}::"MessageStatus"
          FROM channels ch
          WHERE ch.id = m."channelId" AND ch.provider = ${BRIDGE_PROVIDER}
            AND m."externalId" = ${update.id}
            AND m.direction = 'OUTBOUND'::"MessageDirection"
            AND (CASE m.status::text
              WHEN 'PENDING' THEN 0 WHEN 'SENT' THEN 1 WHEN 'DELIVERED' THEN 2 WHEN 'READ' THEN 3 ELSE 4
            END) < ${rank[update.status] ?? 0}
          RETURNING m.id, m."conversationId"
        `;
        for (const row of rows) out.push({ ...row, status: update.status });
      }
      return out;
    });
    await Promise.all(changed.map((row) => notifyMessageStatus(c.env, row.conversationId, row.id, row.status)));
    if (changed.length) {
      await withSql(c.env, getWaitUntil(c), (sql) => onBroadcastReceipts(
        c.env,
        sql,
        changed.map((row) => ({ messageId: row.id, status: row.status })),
      )).catch(() => undefined);
    }
    return c.json({ ok: true, updated: changed.length });
  });

  return routes;
}
