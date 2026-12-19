import type { Sql } from '../../db/client';
import { publishRealtimeEvent } from '../realtime/durable-object';

type Row = Record<string, any> & { id: string };

/**
 * Push a stored message to open CRM tabs: `message.new` for the chat, `conversation.updated`
 * for the inbox list. Messages written outside an HTTP request (webhook queue, AI replies) must
 * call this, or the CRM only sees them after a reload. Never throws: realtime is best-effort.
 */
export async function notifyMessageStored(env: Env, sql: Sql, messageId: string): Promise<void> {
  if (!env.REALTIME) return;
  try {
    const rows = await sql<Row[]>`
      SELECT m.*, m.direction::text AS direction, m.type::text AS type, m.status::text AS status,
        c."unreadCount" AS "conversationUnread", c."lastMessageAt" AS "conversationLastMessageAt"
      FROM messages m
      JOIN conversations c ON c.id = m."conversationId"
      WHERE m.id = ${messageId}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) return;
    const { conversationUnread, conversationLastMessageAt, ...message } = row;
    const conversationId = String(message.conversationId);
    const room = { type: 'conversation' as const, id: conversationId };
    await Promise.all([
      publishRealtimeEvent(env, room, 'message.new', { ...message, senderUser: null, conversationId }),
      publishRealtimeEvent(env, room, 'conversation.updated', {
        id: conversationId,
        lastMessageAt: conversationLastMessageAt ?? message.createdAt,
        unreadCount: Number(conversationUnread) || 0,
        lastMessagePreview: typeof message.text === 'string' && message.text.trim()
          ? message.text.trim().slice(0, 200)
          : null,
      }),
    ]);
  } catch {
    // Realtime must never fail message processing.
  }
}

/** Tell open chats that a message's delivery status changed (PENDING → SENT / FAILED). */
export async function notifyMessageStatus(
  env: Env,
  conversationId: string,
  messageId: string,
  status: string,
): Promise<void> {
  if (!env.REALTIME) return;
  try {
    await publishRealtimeEvent(
      env,
      { type: 'conversation', id: conversationId },
      'message.status',
      { id: messageId, conversationId, status },
    );
  } catch {
    // best-effort
  }
}
