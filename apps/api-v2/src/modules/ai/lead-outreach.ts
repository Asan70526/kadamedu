import type { Sql } from '../../db/client';
import { notifyMessageStored } from '../messaging/realtime-notify';
import { decryptCredentials, type WhatsAppCloudCredentials } from '../messaging/credentials';
import { sendWhatsAppCloudMessage } from '../messaging/providers';
import { OUTREACH_GREETING_TEMPLATE } from './prompts';

type Row = Record<string, any> & { id: string };

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function digits(phone: string): string {
  return phone.replace(/\D/g, '');
}

function graphVersion(env: Env): string {
  return /^v\d+\.\d+$/.test(env.META_GRAPH_API_VERSION?.trim() ?? '')
    ? env.META_GRAPH_API_VERSION!.trim()
    : 'v21.0';
}

async function loadWhatsAppChannel(sql: Sql, env: Env): Promise<{
  id: string;
  externalChannelId: string;
  credentials: WhatsAppCloudCredentials | null;
} | null> {
  const rows = await sql<Row[]>`
    SELECT id, "externalChannelId", "credentialsEncrypted"
    FROM channels
    WHERE type = 'WHATSAPP'::"ChannelType"
      AND provider = 'whatsapp-cloud'
      AND "isActive" = TRUE
      AND status = 'CONNECTED'::"ChannelStatus"
    ORDER BY "updatedAt" DESC
    LIMIT 1
  `;
  const channel = rows[0];
  if (!channel) return null;
  const stored = await decryptCredentials<WhatsAppCloudCredentials>(
    env,
    channel.credentialsEncrypted,
  );
  const credentials = stored?.accessToken && stored.phoneNumberId
    ? stored
    : env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim() && env.WHATSAPP_PHONE_NUMBER_ID?.trim()
      ? {
          accessToken: env.WHATSAPP_CLOUD_ACCESS_TOKEN.trim(),
          phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID.trim(),
        }
      : null;
  if (!credentials) return null;
  return {
    id: channel.id,
    externalChannelId: String(channel.externalChannelId),
    credentials,
  };
}

/**
 * Meta Cloud contacts check. Returns true/false/null (null = check unavailable).
 */
export async function checkWhatsAppNumber(
  env: Env,
  credentials: WhatsAppCloudCredentials,
  phoneDigits: string,
): Promise<'valid' | 'invalid' | 'unknown'> {
  const version = graphVersion(env);
  const phoneNumberId = credentials.phoneNumberId;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/contacts`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          blocking: 'wait',
          force_check: true,
          contacts: [`+${phoneDigits}`, phoneDigits],
        }),
        signal: controller.signal,
      },
    );
    const body = (await response.json().catch(() => null)) as {
      contacts?: Array<{ input?: string; status?: string; wa_id?: string }>;
      error?: { message?: string; code?: number };
    } | null;
    if (!response.ok) {
      // Endpoint may be restricted on some WABA — fall through to send probe.
      return 'unknown';
    }
    const hits = body?.contacts ?? [];
    if (!hits.length) return 'unknown';
    if (hits.some((item) => String(item.status).toLowerCase() === 'valid' || item.wa_id)) {
      return 'valid';
    }
    if (hits.every((item) => String(item.status).toLowerCase() === 'invalid')) {
      return 'invalid';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timeout);
  }
}

async function rejectFakeLead(sql: Sql, lead: Row, reason: string): Promise<void> {
  await sql`
    UPDATE leads SET
      status = 'REJECTED'::"LeadStatus",
      "doNotContact" = TRUE,
      "lostReasonCode" = 'OTHER',
      "lostReason" = ${reason},
      "kanbanPosition" = ${Date.now()},
      "updatedAt" = NOW()
    WHERE id = ${lead.id}
  `;
  await sql`
    INSERT INTO lead_stage_history (id, "leadId", "fromStatus", "toStatus", note, "createdAt")
    VALUES (
      ${makeId()}, ${lead.id},
      ${lead.status}::"LeadStatus", 'REJECTED'::"LeadStatus",
      ${reason}, NOW()
    )
  `;
  try {
    await sql`
      INSERT INTO activities (
        id, type, entity, "entityId", "leadId", "clientId", message, meta, "createdAt"
      ) VALUES (
        ${makeId()}, 'LEAD_REJECTED', 'Lead', ${lead.id}, ${lead.id}, ${lead.clientId},
        ${reason}, ${JSON.stringify({ reason: 'fake_or_unreachable' })}::jsonb, NOW()
      )
    `;
  } catch {
    // best-effort
  }
}

/**
 * After a new site/manual lead: verify WhatsApp phone, create chat, send warm greeting,
 * or reject as fake if the number is not on WhatsApp.
 */
export async function runLeadOutreach(
  env: Env,
  sql: Sql,
  leadId: string,
): Promise<{ ok: boolean; detail: string }> {
  const leads = await sql<Row[]>`
    SELECT l.id, l.number, l."parentName", l.phone, l."childName", l."childAge",
      l.status::text AS status, l."clientId", l."doNotContact",
      l.source::text AS source,
      co.title AS "courseTitle", b.name AS "branchName"
    FROM leads l
    LEFT JOIN courses co ON co.id = l."courseId"
    LEFT JOIN branches b ON b.id = l."branchId"
    WHERE l.id = ${leadId}
    LIMIT 1
  `;
  const lead = leads[0];
  if (!lead) return { ok: false, detail: 'lead_not_found' };
  if (lead.doNotContact) return { ok: false, detail: 'do_not_contact' };
  if (lead.status === 'ENROLLED' || lead.status === 'REJECTED') {
    return { ok: false, detail: 'lead_closed' };
  }

  const phone = digits(String(lead.phone ?? ''));
  if (phone.length < 10) {
    await rejectFakeLead(sql, lead, 'Фейк: некорректный телефон');
    return { ok: false, detail: 'invalid_phone' };
  }

  // Already has an open messenger conversation — skip duplicate outreach.
  const existingConv = await sql<{ id: string }[]>`
    SELECT id FROM conversations
    WHERE "leadId" = ${lead.id} OR "clientId" = ${lead.clientId}
    ORDER BY "updatedAt" DESC LIMIT 1
  `;
  if (existingConv[0]) {
    await sql`
      UPDATE conversations SET "leadId" = COALESCE("leadId", ${lead.id}), "updatedAt" = NOW()
      WHERE id = ${existingConv[0].id}
    `;
    return { ok: true, detail: 'already_has_chat' };
  }

  const channel = await loadWhatsAppChannel(sql, env);
  if (!channel) {
    return { ok: false, detail: 'whatsapp_not_connected' };
  }

  const check = await checkWhatsAppNumber(env, channel.credentials!, phone);
  if (check === 'invalid') {
    await rejectFakeLead(sql, lead, 'Фейк: номер не найден в WhatsApp');
    return { ok: false, detail: 'not_on_whatsapp' };
  }

  const greeting = OUTREACH_GREETING_TEMPLATE({
    parentName: String(lead.parentName ?? ''),
    childName: lead.childName,
    childAge: lead.childAge == null ? null : Number(lead.childAge),
    courseTitle: lead.courseTitle,
    branchName: lead.branchName,
  });

  const externalChatId = phone;
  const conversations = await sql<Row[]>`
    INSERT INTO conversations (
      id, "channelId", "externalChatId", "clientId", "leadId", subject,
      "aiEnabled", "aiMode", status, "lastMessageAt", "createdAt", "updatedAt"
    ) VALUES (
      ${makeId()}, ${channel.id}, ${externalChatId}, ${lead.clientId}, ${lead.id},
      ${lead.parentName || `+${phone}`}, TRUE, 'AUTO'::"AiMode",
      'OPEN'::"ConversationStatus", NOW(), NOW(), NOW()
    )
    ON CONFLICT ("channelId", "externalChatId") DO UPDATE SET
      "clientId" = EXCLUDED."clientId",
      "leadId" = COALESCE(conversations."leadId", EXCLUDED."leadId"),
      "aiEnabled" = TRUE,
      "aiMode" = CASE
        WHEN conversations."aiMode" = 'MANUAL'::"AiMode" THEN conversations."aiMode"
        ELSE 'AUTO'::"AiMode"
      END,
      status = 'OPEN'::"ConversationStatus",
      "updatedAt" = NOW()
    RETURNING id, "channelId"
  `;
  const conversation = conversations[0];
  if (!conversation) return { ok: false, detail: 'conversation_failed' };

  const messageId = makeId();
  await sql`
    INSERT INTO messages (
      id, "conversationId", "channelId", direction, type, text, status,
      "isInternalNote", "aiGenerated", "createdAt"
    ) VALUES (
      ${messageId}, ${conversation.id}, ${channel.id},
      'OUTBOUND'::"MessageDirection", 'TEXT'::"MessageType", ${greeting},
      'PENDING'::"MessageStatus", FALSE, TRUE, NOW()
    )
  `;

  try {
    const sent = await sendWhatsAppCloudMessage(
      env,
      {
        channelType: 'WHATSAPP',
        externalChatId,
        text: greeting,
        messageType: 'TEXT',
        attachments: null,
      },
      fetch,
      channel.credentials,
    );
    await sql`
      UPDATE messages SET
        "externalId" = ${sent.externalId},
        status = 'SENT'::"MessageStatus",
        "sentAt" = NOW(),
        error = NULL
      WHERE id = ${messageId}
    `;
    await notifyMessageStored(env, sql, messageId);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'send_failed';
    // Common Cloud API: number not on WhatsApp / invalid recipient
    if (/not a valid|not on whatsapp|131026|131009|invalid.*user/i.test(detail)) {
      await sql`DELETE FROM messages WHERE id = ${messageId}`;
      await rejectFakeLead(sql, lead, 'Фейк: номер не найден в WhatsApp');
      return { ok: false, detail: 'not_on_whatsapp' };
    }
    await sql`
      UPDATE messages SET status = 'FAILED'::"MessageStatus", error = ${detail.slice(0, 240)}
      WHERE id = ${messageId}
    `;
    try {
      await sql`
        INSERT INTO activities (
          id, type, entity, "entityId", "leadId", "clientId", "conversationId", message, meta, "createdAt"
        ) VALUES (
          ${makeId()}, 'MESSAGE_FAILED', 'Conversation', ${conversation.id}, ${lead.id}, ${lead.clientId},
          ${conversation.id},
          ${/401|unauthorized/i.test(detail)
            ? 'WhatsApp токен недействителен — переподключите канал в Интеграциях'
            : `Не удалось отправить приветствие: ${detail.slice(0, 160)}`},
          ${JSON.stringify({ detail: detail.slice(0, 240) })}::jsonb, NOW()
        )
      `;
    } catch {
      // best-effort
    }
    if (/401|unauthorized/i.test(detail)) {
      return { ok: false, detail: 'whatsapp_token_unauthorized' };
    }
    // Keep chat for manager; still move to consultation so card is visible as contacted attempt
  }

  if (lead.status === 'NEW' || lead.status === 'FIRST_CONTACT') {
    await sql`
      UPDATE leads SET
        status = 'CONSULTATION'::"LeadStatus",
        "kanbanPosition" = ${Date.now()},
        "updatedAt" = NOW()
      WHERE id = ${lead.id}
    `;
    await sql`
      INSERT INTO lead_stage_history (id, "leadId", "fromStatus", "toStatus", note, "createdAt")
      VALUES (
        ${makeId()}, ${lead.id}, ${lead.status}::"LeadStatus", 'CONSULTATION'::"LeadStatus",
        'AI outreach: заявка → Консультация', NOW()
      )
    `;
  }

  await sql`
    UPDATE conversations SET "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${conversation.id}
  `;

  return { ok: true, detail: check === 'valid' ? 'greeted' : 'greeted_unchecked' };
}

export async function enqueueLeadOutreach(env: Env, leadId: string): Promise<void> {
  const queue = env.MESSAGE_WEBHOOK_QUEUE || env.MESSAGE_SEND_QUEUE;
  if (!queue) return;
  await queue.send({ type: 'lead-outreach', leadId });
}
