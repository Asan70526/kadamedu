import { addNoteSchema, aiModeSchema, assignConversationSchema, sendMessageSchema } from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import type { AuthUser } from '../../auth/types';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { conflict, forbidden, notFound, serviceUnavailable, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { publishFromContext } from '../realtime/durable-object';
import { handoffConversation, loadHandoffTimings, returnConversationToAi } from '../handoff/service';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  status: z.enum(['OPEN', 'PENDING', 'CLOSED']).optional(),
  channelId: z.string().trim().max(40).optional(),
  channelType: z.enum(['WHATSAPP', 'TELEGRAM', 'INSTAGRAM']).optional(),
  assignedUserId: z.string().trim().max(40).optional(),
  unreadOnly: z.coerce.boolean().optional(),
  /** «ИИ» tab = autoreply on, «Менеджер» tab = a person handles the chat. */
  mode: z.enum(['AI', 'MANAGER']).optional(),
  search: z.string().trim().max(200).optional(),
});
const messagePageSchema = z.object({
  before: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
type Row = Record<string, any> & { id: string; assignedUserId?: string | null };
type Attachment = NonNullable<z.infer<typeof sendMessageSchema>['attachments']>[number];

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function parseBody<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw validationError(`Некорректные данные: ${label}`, result.error.flatten());
  }
  return result.data;
}

function parseQuery<T>(schema: z.ZodType<T>, c: Context<AppEnv>): T {
  const result = schema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
  if (!result.success) {
    throw validationError('Некорректные параметры запроса', result.error.flatten());
  }
  return result.data;
}

function requestMeta(c: Context<AppEnv>) {
  return {
    ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}

/** Every manager sees every chat (and who handles it) and may step into any AI chat. */
function canViewConversation(_user: AuthUser, _conversation: { assignedUserId?: unknown }): boolean {
  return true;
}

async function getConversation(sql: Sql, id: string, user: AuthUser): Promise<Row> {
  const rows = await sql<Row[]>`
    SELECT c.*,
      json_build_object(
        'id', ch.id, 'type', ch.type::text, 'name', ch.name,
        'status', ch.status::text, 'provider', ch.provider, 'isActive', ch."isActive"
      ) AS channel,
      CASE WHEN cl.id IS NULL THEN NULL ELSE json_build_object(
        'id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone,
        'email', cl.email, 'language', cl.language::text, 'tags', cl.tags,
        'avatarUrl', cl."avatarUrl", 'lastSeenAt', cl."lastSeenAt",
        'branch', CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END
      ) END AS client,
      CASE WHEN l.id IS NULL THEN NULL ELSE json_build_object(
        'id', l.id, 'number', l.number, 'status', l.status::text,
        'course', CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title) END
      ) END AS lead,
      CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object(
        'id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl"
      ) END AS "assignedUser"
    FROM conversations c
    JOIN channels ch ON ch.id = c."channelId"
    LEFT JOIN clients cl ON cl.id = c."clientId"
    LEFT JOIN branches b ON b.id = cl."branchId"
    LEFT JOIN leads l ON l.id = c."leadId"
    LEFT JOIN courses co ON co.id = l."courseId"
    LEFT JOIN users u ON u.id = c."assignedUserId"
    WHERE c.id = ${id}
  `;
  const conversation = rows[0];
  if (!conversation) throw notFound('Диалог не найден');
  if (!canViewConversation(user, conversation)) throw forbidden('Диалог закреплён за другим сотрудником');
  return conversation;
}

async function writeActivity(
  sql: Sql,
  input: {
    type: string;
    conversationId: string | null;
    entityId: string;
    actorId?: string | null;
    clientId?: string | null;
    message: string;
    ip?: string;
    userAgent?: string;
  },
): Promise<void> {
  try {
    await sql`
      INSERT INTO activities (
        id, type, entity, "entityId", "actorId", "conversationId", "clientId",
        message, ip, "userAgent", "createdAt"
      ) VALUES (
        ${makeId()}, ${input.type}, 'Conversation', ${input.entityId}, ${input.actorId ?? null},
        ${input.conversationId}, ${input.clientId ?? null}, ${input.message},
        ${input.ip ?? null}, ${input.userAgent ?? null}, NOW()
      )
    `;
  } catch {
    // As in Nest, audit persistence must not make a successful CRM operation fail.
  }
}

export function createConversationRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/conversations', auth, requirePermission('conversations:read'), async (c) => {
    const query = parseQuery(listSchema, c);
    const user = c.get('authUser');
    const offset = (query.page - 1) * query.pageSize;
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      // All staff see all chats; the assignee is shown on each row.
      const scope = true;
      const mode = query.mode ?? null;
      const [items, totals] = await Promise.all([
        sql<Row[]>`
          SELECT c.*,
            c.status::text AS status, c."aiMode"::text AS "aiMode",
            json_build_object('id', ch.id, 'type', ch.type::text, 'name', ch.name,
              'status', ch.status::text, 'provider', ch.provider, 'isActive', ch."isActive") AS channel,
            CASE WHEN cl.id IS NULL THEN NULL ELSE json_build_object(
              'id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone,
              'language', cl.language::text, 'tags', cl.tags, 'avatarUrl', cl."avatarUrl",
              'lastSeenAt', cl."lastSeenAt", 'online', FALSE,
              'branch', CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END
            ) END AS client,
            CASE WHEN l.id IS NULL THEN NULL ELSE json_build_object(
              'id', l.id, 'number', l.number, 'status', l.status::text,
              'course', CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title) END
            ) END AS lead,
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl") END AS "assignedUser",
            lm."createdAt" AS "lastMessageAt",
            CASE WHEN c."aiEnabled" THEN NULL ELSE (
              SELECT min(wm."createdAt") FROM messages wm
              WHERE wm."conversationId" = c.id AND wm.direction = 'INBOUND'::"MessageDirection"
                AND wm."createdAt" > COALESCE((
                  SELECT max(hm."createdAt") FROM messages hm
                  WHERE hm."conversationId" = c.id AND hm.direction = 'OUTBOUND'::"MessageDirection"
                    AND hm."isInternalNote" = FALSE AND hm."aiGenerated" = FALSE
                ), to_timestamp(0))
            ) END AS "waitingSince",
            CASE WHEN lm.id IS NULL THEN NULL ELSE json_build_object(
              'id', lm.id, 'text', lm.text, 'isInternalNote', lm."isInternalNote",
              'createdAt', lm."createdAt"
            ) END AS "lastMessage"
          FROM conversations c
          JOIN channels ch ON ch.id = c."channelId"
          LEFT JOIN clients cl ON cl.id = c."clientId"
          LEFT JOIN branches b ON b.id = cl."branchId"
          LEFT JOIN leads l ON l.id = c."leadId"
          LEFT JOIN courses co ON co.id = l."courseId"
          LEFT JOIN users u ON u.id = c."assignedUserId"
          LEFT JOIN LATERAL (
            SELECT m.id, m.text, m."isInternalNote", m."createdAt"
            FROM messages m WHERE m."conversationId" = c.id
            ORDER BY m."createdAt" DESC LIMIT 1
          ) lm ON TRUE
          WHERE (${scope} OR c."assignedUserId" IS NULL OR c."assignedUserId" = ${user.id})
            AND (${query.status ?? null}::text IS NULL OR c.status::text = ${query.status ?? ''})
            AND (${query.channelId ?? null}::text IS NULL OR c."channelId" = ${query.channelId ?? ''})
            AND (${query.channelType ?? null}::text IS NULL OR ch.type::text = ${query.channelType ?? ''})
            AND (${query.assignedUserId ?? null}::text IS NULL OR c."assignedUserId" = ${query.assignedUserId ?? ''})
            AND (NOT ${query.unreadOnly ?? false} OR c."unreadCount" > 0)
            AND (${mode}::text IS NULL OR (${mode} = 'AI') = c."aiEnabled")
            AND (
              ${query.search ?? null}::text IS NULL OR
              cl."parentName" ILIKE '%' || ${query.search ?? ''} || '%' OR
              cl.phone ILIKE '%' || ${query.search ?? ''} || '%' OR
              c.subject ILIKE '%' || ${query.search ?? ''} || '%' OR
              EXISTS (SELECT 1 FROM messages sm WHERE sm."conversationId" = c.id
                AND sm.text ILIKE '%' || ${query.search ?? ''} || '%')
            )
          ORDER BY c."lastMessageAt" DESC
          LIMIT ${query.pageSize} OFFSET ${offset}
        `,
        sql<{ total: number }[]>`
          SELECT count(*)::int AS total
          FROM conversations c JOIN channels ch ON ch.id = c."channelId"
          LEFT JOIN clients cl ON cl.id = c."clientId"
          WHERE (${scope} OR c."assignedUserId" IS NULL OR c."assignedUserId" = ${user.id})
            AND (${query.status ?? null}::text IS NULL OR c.status::text = ${query.status ?? ''})
            AND (${query.channelId ?? null}::text IS NULL OR c."channelId" = ${query.channelId ?? ''})
            AND (${query.channelType ?? null}::text IS NULL OR ch.type::text = ${query.channelType ?? ''})
            AND (${query.assignedUserId ?? null}::text IS NULL OR c."assignedUserId" = ${query.assignedUserId ?? ''})
            AND (NOT ${query.unreadOnly ?? false} OR c."unreadCount" > 0)
            AND (${mode}::text IS NULL OR (${mode} = 'AI') = c."aiEnabled")
            AND (
              ${query.search ?? null}::text IS NULL OR
              cl."parentName" ILIKE '%' || ${query.search ?? ''} || '%' OR
              cl.phone ILIKE '%' || ${query.search ?? ''} || '%' OR
              c.subject ILIKE '%' || ${query.search ?? ''} || '%' OR
              EXISTS (SELECT 1 FROM messages sm WHERE sm."conversationId" = c.id
                AND sm.text ILIKE '%' || ${query.search ?? ''} || '%')
            )
        `,
      ]);
      return { items, total: totals[0]?.total ?? 0 };
    });
    const items = result.items.map((row) => ({
      ...row,
      lastMessagePreview: row.lastMessage?.text?.trim() ||
        (row.lastMessage?.isInternalNote ? 'Заметка' : null),
      lastMessageAt: row.lastMessageAt ?? row.lastMessage?.createdAt ?? null,
    }));
    return c.json({
      items,
      total: result.total,
      page: query.page,
      pageSize: query.pageSize,
      pageCount: Math.ceil(result.total / query.pageSize),
    });
  });

  routes.get('/conversations/stats', auth, requirePermission('conversations:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const user = c.get('authUser');
      void user;
      const timings = await loadHandoffTimings(sql);
      const rows = await sql<{
        status: string; total: number; unread: number; unassigned: number;
        ai: number; manager: number; waiting: number; overdue: number;
      }[]>`
        SELECT w.status, count(*)::int AS total,
          count(*) FILTER (WHERE w."unreadCount" > 0)::int AS unread,
          count(*) FILTER (WHERE w."assignedUserId" IS NULL AND w.status = 'OPEN')::int AS unassigned,
          count(*) FILTER (WHERE w."aiEnabled")::int AS ai,
          count(*) FILTER (WHERE NOT w."aiEnabled" AND w.status <> 'CLOSED')::int AS manager,
          count(*) FILTER (WHERE NOT w."aiEnabled" AND w.status <> 'CLOSED' AND w."waitingSince" IS NOT NULL)::int AS waiting,
          count(*) FILTER (WHERE NOT w."aiEnabled" AND w.status <> 'CLOSED'
            AND w."waitingSince" < NOW() - make_interval(hours => ${timings.overdueHours}))::int AS overdue
        FROM (
          SELECT c.status::text AS status, c."unreadCount", c."assignedUserId", c."aiEnabled",
            CASE WHEN c."aiEnabled" THEN NULL ELSE (
              SELECT min(wm."createdAt") FROM messages wm
              WHERE wm."conversationId" = c.id AND wm.direction = 'INBOUND'::"MessageDirection"
                AND wm."createdAt" > COALESCE((
                  SELECT max(hm."createdAt") FROM messages hm
                  WHERE hm."conversationId" = c.id AND hm.direction = 'OUTBOUND'::"MessageDirection"
                    AND hm."isInternalNote" = FALSE AND hm."aiGenerated" = FALSE
                ), to_timestamp(0))
            ) END AS "waitingSince"
          FROM conversations c
        ) w
        GROUP BY w.status
      `;
      const stats = {
        open: 0, pending: 0, unread: 0, unassigned: 0,
        ai: 0, manager: 0, managerWaiting: 0, managerOverdue: 0,
        overdueHours: timings.overdueHours,
      };
      for (const row of rows) {
        if (row.status === 'OPEN') stats.open += Number(row.total ?? 0);
        if (row.status === 'PENDING') stats.pending += Number(row.total ?? 0);
        stats.unread += Number(row.unread ?? 0);
        stats.unassigned += Number(row.unassigned ?? 0);
        stats.ai += Number(row.ai ?? 0);
        stats.manager += Number(row.manager ?? 0);
        stats.managerWaiting += Number(row.waiting ?? 0);
        stats.managerOverdue += Number(row.overdue ?? 0);
      }
      return c.json(stats);
    }),
  );

  routes.get('/conversations/assignable-users', auth, requirePermission('conversations:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql`
        SELECT u.id, u.name, u.role::text AS role, u."avatarUrl",
          CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('name', b.name) END AS branch
        FROM users u LEFT JOIN branches b ON b.id = u."branchId"
        WHERE u."isActive" = TRUE
        ORDER BY u.role, u.name
      `;
      return c.json(rows);
    }),
  );

  routes.get('/conversations/:id/messages', auth, requirePermission('conversations:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const user = c.get('authUser');
      const id = c.req.param('id');
      await getConversation(sql, id, user);
      const query = parseQuery(messagePageSchema, c);
      const rows = await sql<Row[]>`
        SELECT m.*, m.direction::text AS direction, m.type::text AS type, m.status::text AS status,
          CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS "senderUser"
        FROM messages m LEFT JOIN users u ON u.id = m."senderUserId"
        WHERE m."conversationId" = ${id}
          AND (${query.before ?? null}::text IS NULL OR m."createdAt" < (
            SELECT beforeMessage."createdAt" FROM messages beforeMessage
            WHERE beforeMessage.id = ${query.before ?? ''}
              AND beforeMessage."conversationId" = ${id}
          ))
        ORDER BY m."createdAt" DESC
        LIMIT ${query.limit + 1}
      `;
      const hasMore = rows.length > query.limit;
      return c.json({ items: rows.slice(0, query.limit).reverse(), hasMore });
    }),
  );

  routes.get('/conversations/:id', auth, requirePermission('conversations:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const user = c.get('authUser');
      const id = c.req.param('id');
      const conversation = await getConversation(sql, id, user);
      const [messages, suggestions] = await Promise.all([
        sql<Row[]>`
          SELECT m.*, m.direction::text AS direction, m.type::text AS type, m.status::text AS status,
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS "senderUser"
          FROM messages m LEFT JOIN users u ON u.id = m."senderUserId"
          WHERE m."conversationId" = ${id}
          ORDER BY m."createdAt" DESC LIMIT 50
        `,
        sql`
          SELECT * FROM ai_suggestions WHERE "conversationId" = ${id}
            AND status = 'PENDING'::"SuggestionStatus"
          ORDER BY "createdAt" DESC LIMIT 5
        `,
      ]);
      return c.json({ ...conversation, messages: messages.reverse(), hasMoreMessages: messages.length === 50, suggestions });
    }),
  );

  routes.post('/conversations/:id/read', auth, requirePermission('conversations:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const conversation = await getConversation(sql, c.req.param('id'), c.get('authUser'));
      await sql`UPDATE conversations SET "unreadCount" = 0, "updatedAt" = NOW() WHERE id = ${conversation.id}`;
      return c.json({ ok: true });
    }),
  );

  routes.post('/conversations/:id/notes', auth, requirePermission('messages:note'), async (c) => {
    const body = parseBody(addNoteSchema, await c.req.json().catch(() => null), 'заметка');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const conversation = await getConversation(sql, c.req.param('id'), c.get('authUser'));
      const rows = await sql<Row[]>`
        INSERT INTO messages (
          id, "conversationId", "channelId", direction, type, text, status,
          "isInternalNote", "senderUserId", "sentAt", "createdAt"
        ) VALUES (
          ${makeId()}, ${conversation.id}, ${conversation.channelId},
          'OUTBOUND'::"MessageDirection", 'TEXT'::"MessageType", ${body.text},
          'SENT'::"MessageStatus", TRUE, ${c.get('authUser').id}, NOW(), NOW()
        ) RETURNING *
      `;
      const message = rows[0];
      await sql`UPDATE conversations SET "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${conversation.id}`;
      await writeActivity(sql, {
        type: 'CONVERSATION_NOTE_ADDED',
        conversationId: conversation.id,
        entityId: conversation.id,
        actorId: c.get('authUser').id,
        clientId: conversation.clientId,
        message: 'Добавлена внутренняя заметка',
        ...requestMeta(c),
      });
      const sender = await sql`SELECT id, name FROM users WHERE id = ${c.get('authUser').id}`;
      return { ...message, senderUser: sender[0] ?? null };
    });
    publishFromContext(
      c,
      { type: 'conversation', id: c.req.param('id') },
      'message.new',
      result,
    );
    return c.json(result);
  });

  routes.post('/conversations/:id/messages', auth, requirePermission('messages:send'), async (c) => {
    const body = parseBody(sendMessageSchema, await c.req.json().catch(() => null), 'сообщение');
    if (body.isInternalNote) {
      const note = parseBody(addNoteSchema, { text: body.text ?? '' }, 'заметка');
      const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
        const conversation = await getConversation(sql, c.req.param('id'), c.get('authUser'));
        const rows = await sql<Row[]>`
          INSERT INTO messages (
            id, "conversationId", "channelId", direction, type, text, status,
            "isInternalNote", "senderUserId", "sentAt", "createdAt"
          ) VALUES (
            ${makeId()}, ${conversation.id}, ${conversation.channelId},
            'OUTBOUND'::"MessageDirection", 'TEXT'::"MessageType", ${note.text},
            'SENT'::"MessageStatus", TRUE, ${c.get('authUser').id}, NOW(), NOW()
          ) RETURNING *
        `;
        return { messages: rows };
      });
      for (const message of result.messages) {
        publishFromContext(c, { type: 'conversation', id: c.req.param('id') }, 'message.new', message);
      }
      return c.json(result);
    }

    const queue = c.env.MESSAGE_SEND_QUEUE;
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const conversation = await getConversation(sql, c.req.param('id'), c.get('authUser'));
      const cloudProviderSupported =
        (conversation.channel?.type === 'WHATSAPP' && conversation.channel?.provider === 'whatsapp-cloud') ||
        (conversation.channel?.type === 'TELEGRAM' && conversation.channel?.provider === 'telegram-bot') ||
        // WhatsApp via the office computer (wa-bridge): queued and sent when the bridge is online.
        (conversation.channel?.type === 'WHATSAPP' && conversation.channel?.provider === 'baileys') ||
        // Instagram via the office computer (ig-bridge): text only, queued while it is offline.
        (conversation.channel?.type === 'INSTAGRAM' && conversation.channel?.provider === 'ig-bridge');
      if (!cloudProviderSupported) {
        throw serviceUnavailable(
          'Этот канал не поддерживается отправкой API v2. QR/личные Baileys и GramJS сессии не переносятся; ' +
          'исходящие сообщения доступны только через WhatsApp Cloud API или Telegram Bot API. ' +
          'Instagram webhook остаётся на Meta Graph API, исходящая отправка API v2 пока недоступна.',
        );
      }
      if (
        conversation.channel?.type === 'INSTAGRAM' && conversation.channel?.provider === 'ig-bridge'
        && (body.attachments?.length ?? 0) > 0
      ) {
        throw serviceUnavailable('В Instagram из CRM пока можно отправлять только текст.');
      }
      if (!queue) throw serviceUnavailable('Очередь отправки сообщений не настроена');
      if (!conversation.channel?.isActive || conversation.channel?.status !== 'CONNECTED') {
        throw conflict('Канал отключён. Включите его в разделе «Каналы».');
      }
      const parts: Array<{ text: string; attachment: Attachment | null }> = [];
      if (body.text?.trim()) parts.push({ text: body.text.trim(), attachment: null });
      for (const attachment of body.attachments ?? []) {
        parts.push({ text: '', attachment });
      }
      const created: Row[] = [];
      for (const part of parts) {
        const mime = part.attachment?.mimeType ?? '';
        const messageType = mime.startsWith('image/') ? 'IMAGE'
          : mime.startsWith('video/') ? 'VIDEO'
            : mime.startsWith('audio/') ? 'AUDIO' : part.attachment ? 'DOCUMENT' : 'TEXT';
        const rows = await sql<Row[]>`
          INSERT INTO messages (
            id, "conversationId", "channelId", direction, type, text, attachments, status,
            "isInternalNote", "senderUserId", "aiGenerated", "createdAt"
          ) VALUES (
            ${makeId()}, ${conversation.id}, ${conversation.channelId}, 'OUTBOUND'::"MessageDirection",
            ${messageType}::"MessageType", ${part.text},
            ${part.attachment ? JSON.stringify([{ ...part.attachment }]) : null}::jsonb,
            'PENDING'::"MessageStatus", FALSE, ${c.get('authUser').id}, FALSE, NOW()
          ) RETURNING *
        `;
        const message = rows[0];
        if (message) created.push(message);
      }
      await sql`UPDATE conversations SET "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${conversation.id}`;
      // A manager wrote to the client: the AI stops answering and the chat moves to «Менеджер».
      await handoffConversation(c.env, sql, {
        conversationId: conversation.id,
        reasonCode: 'manager_reply',
        actorUserId: c.get('authUser').id,
        assignToActor: true,
      });
      await writeActivity(sql, {
        type: 'MESSAGE_QUEUED',
        conversationId: conversation.id,
        entityId: conversation.id,
        actorId: c.get('authUser').id,
        clientId: conversation.clientId,
        message: `Отправлено сообщений в очередь: ${created.length}`,
        ...requestMeta(c),
      });
      return { conversationId: conversation.id, messages: created };
    });
    if (!queue) throw serviceUnavailable('Очередь отправки сообщений не настроена');
    try {
      for (const message of result.messages) {
        await queue.send({ type: 'outbound-message', messageId: message.id });
      }
    } catch {
      throw serviceUnavailable('Не удалось поставить сообщение в очередь отправки');
    }
    for (const message of result.messages) {
      publishFromContext(
        c,
        { type: 'conversation', id: result.conversationId },
        'message.new',
        { ...message, conversationId: result.conversationId },
      );
    }
    return c.json(result);
  });

  routes.post('/conversations/:id/assign', auth, requirePermission('conversations:assign'), async (c) => {
    const body = parseBody(assignConversationSchema, await c.req.json().catch(() => null), 'назначение');
    const user = c.get('authUser');
    const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await getConversation(sql, c.req.param('id'), user);
      if (body.userId) {
        const assignee = await sql`
          SELECT id FROM users WHERE id = ${body.userId} AND "isActive" = TRUE
            AND role IN ('ADMIN'::"Role", 'MANAGER'::"Role", 'SUPERVISOR'::"Role')
        `;
        if (!assignee[0]) throw validationError('Сотрудник не найден');
      }
      const rows = await sql<Row[]>`
        UPDATE conversations SET "assignedUserId" = ${body.userId},
          status = CASE WHEN ${body.userId ?? null}::text IS NOT NULL THEN 'OPEN'::"ConversationStatus" ELSE status END,
          "updatedAt" = NOW()
        WHERE id = ${current.id} RETURNING *
      `;
      if (body.userId) {
        await sql`
          INSERT INTO notifications (id, "userId", type, title, body, entity, "entityId", "createdAt")
          VALUES (${makeId()}, ${body.userId}, 'CONVERSATION_ASSIGNED', 'Вам передан диалог',
            ${current.client?.parentName ?? current.subject ?? ''}, 'Conversation', ${current.id}, NOW())
        `;
      }
      await writeActivity(sql, {
        type: 'CONVERSATION_ASSIGNED', conversationId: current.id, entityId: current.id,
        actorId: user.id, clientId: current.clientId,
        message: body.userId ? 'Диалог назначен сотруднику' : 'Назначение снято',
        ...requestMeta(c),
      });
      return rows[0];
    });
    if (updated) {
      publishFromContext(c, { type: 'conversation', id: updated.id }, 'conversation.updated', updated);
    }
    if (body.userId && updated) {
      publishFromContext(c, { type: 'user', id: body.userId }, 'notification.new', {
        type: 'CONVERSATION_ASSIGNED',
        conversationId: updated.id,
      });
    }
    return c.json(updated);
  });

  routes.post('/conversations/:id/takeover', auth, requirePermission('conversations:write'), async (c) => {
    const user = c.get('authUser');
    const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await getConversation(sql, c.req.param('id'), user);
      await handoffConversation(c.env, sql, {
        conversationId: current.id,
        reasonCode: 'takeover',
        actorUserId: user.id,
        assignToActor: true,
      });
      const rows = await sql<Row[]>`
        UPDATE conversations SET "assignedUserId" = ${user.id}, "aiEnabled" = FALSE,
          "aiMode" = 'MANUAL'::"AiMode", "handoffAt" = COALESCE("handoffAt", NOW()), "updatedAt" = NOW()
        WHERE id = ${current.id}
        RETURNING *, "aiMode"::text AS "aiMode", status::text AS status
      `;
      const assignee = await sql<{ id: string; name: string; avatarUrl: string | null }[]>`
        SELECT id, name, "avatarUrl" FROM users WHERE id = ${user.id}
      `;
      if (rows[0]) rows[0].assignedUser = assignee[0] ?? null;
      await writeActivity(sql, {
        type: 'CONVERSATION_TAKEOVER', conversationId: current.id, entityId: current.id,
        actorId: user.id, clientId: current.clientId, message: 'Менеджер принял диалог, ИИ отключён',
        ...requestMeta(c),
      });
      return rows[0];
    });
    if (updated) {
      publishFromContext(c, { type: 'conversation', id: updated.id }, 'conversation.takeover', updated);
    }
    return c.json(updated);
  });

  /** «Передать менеджеру»: move an AI chat to the «Менеджер» tab by hand. */
  routes.post('/conversations/:id/handoff', auth, requirePermission('conversations:write'), async (c) => {
    const user = c.get('authUser');
    const body = z.object({ note: z.string().trim().max(500).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await getConversation(sql, c.req.param('id'), user);
      await handoffConversation(c.env, sql, {
        conversationId: current.id,
        reasonCode: 'manual',
        details: body.success ? body.data.note ?? null : null,
        actorUserId: user.id,
      });
      const rows = await sql<Row[]>`
        SELECT *, "aiMode"::text AS "aiMode", status::text AS status FROM conversations WHERE id = ${current.id}
      `;
      return rows[0];
    });
    return c.json(updated);
  });

  /** «Вернуть ИИ»: autoreply on again, the chat goes back to the «ИИ» tab. */
  routes.post('/conversations/:id/return-ai', auth, requirePermission('conversations:write'), async (c) => {
    const user = c.get('authUser');
    const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await getConversation(sql, c.req.param('id'), user);
      return returnConversationToAi(c.env, sql, current.id, user.id);
    });
    return c.json(updated);
  });

  routes.post('/conversations/:id/ai-mode', auth, requirePermission('conversations:write'), async (c) => {
    const body = parseBody(aiModeSchema, await c.req.json().catch(() => null), 'режим ИИ');
    const user = c.get('authUser');
    const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await getConversation(sql, c.req.param('id'), user);
      const rows = await sql<Row[]>`
        UPDATE conversations SET "aiMode" = ${body.aiMode}::"AiMode",
          "aiEnabled" = COALESCE(${body.aiEnabled ?? null}::boolean, "aiEnabled"),
          "updatedAt" = NOW()
        WHERE id = ${current.id} RETURNING *
      `;
      await writeActivity(sql, {
        type: 'CONVERSATION_AI_MODE', conversationId: current.id, entityId: current.id,
        actorId: user.id, clientId: current.clientId, message: `Режим ИИ: ${body.aiMode}`,
        ...requestMeta(c),
      });
      return rows[0];
    });
    if (updated) {
      publishFromContext(c, { type: 'conversation', id: updated.id }, 'conversation.updated', updated);
    }
    return c.json(updated);
  });

  const setStatus = (status: 'OPEN' | 'CLOSED') =>
    async (c: Context<AppEnv>) => {
      const user = c.get('authUser');
      const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
        const conversationId = c.req.param('id') ?? '';
        const current = await getConversation(sql, conversationId, user);
        const rows = await sql<Row[]>`
          UPDATE conversations SET status = ${status}::"ConversationStatus",
            "closedAt" = ${status === 'CLOSED' ? new Date() : null}, "updatedAt" = NOW()
          WHERE id = ${current.id} RETURNING *
        `;
        await writeActivity(sql, {
          type: 'CONVERSATION_STATUS_CHANGED', conversationId: current.id, entityId: current.id,
          actorId: user.id, clientId: current.clientId, message: `Статус диалога: ${status}`,
          ...requestMeta(c),
        });
        return rows[0];
      });
      if (updated) {
        publishFromContext(c, { type: 'conversation', id: updated.id }, 'conversation.updated', updated);
      }
      return c.json(updated);
    };
  routes.post('/conversations/:id/close', auth, requirePermission('conversations:close'), setStatus('CLOSED'));
  routes.post('/conversations/:id/reopen', auth, requirePermission('conversations:close'), setStatus('OPEN'));

  routes.delete('/conversations/:id', auth, requirePermission('conversations:write'), async (c) => {
    const user = c.get('authUser');
    const id = c.req.param('id');
    await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await getConversation(sql, id, user);
      await sql`DELETE FROM conversations WHERE id = ${id}`;
      await writeActivity(sql, {
        type: 'CONVERSATION_DELETED', conversationId: null, entityId: id,
        actorId: user.id, clientId: current.clientId, message: 'Диалог удалён из CRM',
        ...requestMeta(c),
      });
    });
    publishFromContext(c, { type: 'conversation', id }, 'conversation.deleted', { id });
    return c.json({ ok: true, id });
  });

  return routes;
}
