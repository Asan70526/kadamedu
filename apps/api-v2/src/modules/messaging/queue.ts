import { withSql, type Sql } from '../../db/client';
import { runInboundAiPipeline, type InboundAiEvent } from '../ai/inbound-pipeline';
import { runLeadOutreach } from '../ai/lead-outreach';
import { decryptCredentials, type WhatsAppCloudCredentials } from './credentials';
import { sendCloudMessage } from './providers';
import { notifyMessageStatus, notifyMessageStored } from './realtime-notify';
import { notifyBridgeOutbox, processBridgeMessages } from './wa-bridge';
import { notifyIgBridgeOutbox, processIgBridgeMessages } from './ig-bridge';
import { handleStaffTelegramMessage } from '../handoff/service';

export type MessagingQueueBody =
  | { type: 'inbound-webhook'; provider: 'whatsapp' | 'telegram' | 'instagram'; payload: unknown }
  /** Messages from the office WhatsApp bridge (Baileys). */
  | { type: 'inbound-webhook'; provider: 'baileys'; payload: unknown }
  /** Messages from the office Instagram bridge (instagrapi). */
  | { type: 'inbound-webhook'; provider: 'ig-bridge'; payload: unknown }
  | { type: 'outbound-message'; messageId: string }
  | { type: 'lead-outreach'; leadId: string };

export type IngestResult = InboundAiEvent & { direction: 'INBOUND' | 'OUTBOUND' };

export type IncomingMessage = {
  externalChatId: string;
  externalMessageId: string;
  contactId: string;
  contactName: string;
  phone?: string;
  text: string;
  messageType: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'AUDIO';
  attachments: Array<Record<string, string>>;
  timestamp: Date;
};

export type ChannelInput = {
  type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM';
  provider: 'whatsapp-cloud' | 'telegram-bot' | 'meta' | 'baileys' | 'ig-bridge';
  externalChannelId: string;
  name: string;
  accountLabel?: string | null;
};

function id(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function obj(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {};
}

function safeDate(value: unknown, unit: 'seconds' | 'milliseconds' = 'seconds'): Date {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return new Date();
  const date = new Date(unit === 'seconds' ? numeric * 1000 : numeric);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function phoneDigits(value?: string): string {
  return (value ?? '').replace(/\D/g, '');
}

function parseWhatsAppMessage(message: Record<string, any>, contactName: string): IncomingMessage | null {
  const from = String(message.from ?? '');
  const externalMessageId = String(message.id ?? '');
  if (!from || !externalMessageId) return null;
  const type = String(message.type ?? 'text').toLowerCase();
  const content = obj(message[type]);
  const mediaType = ['image', 'video', 'audio', 'document'].includes(type) ? type : '';
  const messageType = mediaType ? type.toUpperCase() as IncomingMessage['messageType'] : 'TEXT';
  const attachments = mediaType
    ? [{
        providerMediaId: String(content.id ?? ''),
        mimeType: String(content.mime_type ?? ''),
        ...(content.filename ? { fileName: String(content.filename) } : {}),
      }]
    : [];
  const text = String(content.body ?? content.caption ?? '');
  return {
    externalChatId: from,
    externalMessageId,
    contactId: from,
    contactName: contactName || `+${from}`,
    phone: from,
    text,
    messageType,
    attachments,
    timestamp: safeDate(message.timestamp),
  };
}

function parseTelegramMessage(message: Record<string, any>): IncomingMessage | null {
  const chat = obj(message.chat);
  const sender = obj(message.from);
  const chatId = chat.id == null ? '' : String(chat.id);
  const externalMessageId = message.message_id == null ? '' : String(message.message_id);
  const contactId = sender.id == null ? chatId : String(sender.id);
  if (!chatId || !externalMessageId) return null;
  const typeName = ['photo', 'video', 'audio', 'voice', 'document'].find((key) => message[key]);
  const messageType: IncomingMessage['messageType'] = typeName === 'photo' ? 'IMAGE'
    : typeName === 'video' ? 'VIDEO'
      : typeName === 'audio' || typeName === 'voice' ? 'AUDIO'
        : typeName === 'document' ? 'DOCUMENT' : 'TEXT';
  const media = typeName ? obj(Array.isArray(message[typeName]) ? message[typeName].at(-1) : message[typeName]) : {};
  const name = [sender.first_name, sender.last_name].filter(Boolean).join(' ')
    || (sender.username ? `@${String(sender.username)}` : `Telegram ${contactId}`);
  return {
    externalChatId: chatId,
    externalMessageId,
    contactId,
    contactName: name,
    phone: typeof sender.phone_number === 'string' ? sender.phone_number : undefined,
    text: String(message.text ?? message.caption ?? ''),
    messageType,
    attachments: typeName ? [{
      providerMediaId: String(media.file_id ?? ''),
      mimeType: String(media.mime_type ?? ''),
      ...(media.file_name ? { fileName: String(media.file_name) } : {}),
    }] : [],
    timestamp: safeDate(message.date),
  };
}

function parseInstagramMessage(event: Record<string, any>): IncomingMessage | null {
  const message = obj(event.message);
  const sender = obj(event.sender);
  const externalChatId = sender.id == null ? '' : String(sender.id);
  const externalMessageId = String(message.mid ?? '');
  if (!externalChatId || !externalMessageId || message.is_echo === true) return null;
  const attachments = Array.isArray(message.attachments)
    ? message.attachments.map((item: unknown) => {
        const attachment = obj(item);
        const payload = obj(attachment.payload);
        return {
          ...(typeof payload.url === 'string' ? { url: payload.url } : {}),
          mimeType: String(attachment.type ?? ''),
        };
      })
    : [];
  const messageType = attachments.some((item) => item.mimeType === 'image') ? 'IMAGE' : 'TEXT';
  return {
    externalChatId,
    externalMessageId,
    contactId: externalChatId,
    contactName: externalChatId,
    text: String(message.text ?? ''),
    messageType,
    attachments,
    timestamp: safeDate(event.timestamp, 'milliseconds'),
  };
}

async function upsertChannel(
  sql: Sql,
  input: ChannelInput,
): Promise<{ id: string; isActive: boolean }> {
  const rows = await sql<{ id: string; isActive: boolean }[]>`
    INSERT INTO channels (
      id, type, name, provider, "externalChannelId", status, "statusMessage",
      "accountLabel", "isActive", "createdAt", "updatedAt"
    ) VALUES (
      ${id()}, ${input.type}::"ChannelType", ${input.name}, ${input.provider},
      ${input.externalChannelId}, 'CONNECTED'::"ChannelStatus", 'webhook_active',
      ${input.accountLabel ?? null}, TRUE, NOW(), NOW()
    )
    ON CONFLICT (provider, "externalChannelId") DO UPDATE SET
      "accountLabel" = COALESCE(channels."accountLabel", EXCLUDED."accountLabel"),
      status = CASE WHEN channels."isActive" THEN 'CONNECTED'::"ChannelStatus" ELSE channels.status END,
      "statusMessage" = CASE WHEN channels."isActive" THEN 'webhook_active' ELSE channels."statusMessage" END,
      "updatedAt" = NOW()
    RETURNING id, "isActive"
  `;
  if (!rows[0]) throw new Error('Channel upsert returned no row');
  return rows[0];
}

async function resolveOrCreateLead(
  tx: Sql,
  clientId: string,
  managerId: string | null,
  channelType: ChannelInput['type'],
  parentName: string,
  phone: string,
  commentText: string,
  allowCreate = true,
): Promise<string | null> {
  const open = await tx<{ id: string }[]>`
    SELECT id FROM leads
    WHERE "clientId" = ${clientId}
      AND status NOT IN ('ENROLLED'::"LeadStatus", 'REJECTED'::"LeadStatus")
    ORDER BY "createdAt" DESC
    LIMIT 1
  `;
  if (open[0]?.id) return open[0].id;
  if (!allowCreate) return null;

  const position = await tx<{ position: string | number | null }[]>`
    SELECT max("kanbanPosition") AS position FROM leads WHERE status = 'NEW'::"LeadStatus"
  `;
  const kanbanPosition = Number(position[0]?.position ?? 0) + 1000;
  const leadId = id();
  const channelLabel = channelType === 'WHATSAPP'
    ? 'WhatsApp'
    : channelType === 'INSTAGRAM'
      ? 'Instagram'
      : 'Telegram';
  await tx`
    INSERT INTO leads (
      id, "clientId", "managerId", "parentName", phone, "childName", comment,
      source, status, "kanbanPosition", "paymentPath", "createdAt", "updatedAt"
    ) VALUES (
      ${leadId}, ${clientId}, ${managerId}, ${parentName}, ${phone}, '',
      ${`Обращение через ${channelLabel}: ${commentText.slice(0, 300) || 'вложение'}`},
      ${channelType}::"LeadSource", 'NEW'::"LeadStatus", ${kanbanPosition},
      'UNKNOWN'::"LeadPaymentPath", NOW(), NOW()
    )
  `;
  await tx`
    INSERT INTO lead_stage_history (id, "leadId", "toStatus", note, "createdAt")
    VALUES (${id()}, ${leadId}, 'NEW'::"LeadStatus", 'Создана из входящего сообщения', NOW())
  `;
  return leadId;
}

export async function ingestMessage(
  sql: Sql,
  provider: ChannelInput['provider'],
  channel: ChannelInput,
  incoming: IncomingMessage,
  options?: { direction?: 'INBOUND' | 'OUTBOUND'; messageStatus?: string; keepClientName?: boolean },
): Promise<IngestResult | null> {
  const keepName = options?.keepClientName === true;
  const direction = options?.direction ?? 'INBOUND';
  const messageStatus = options?.messageStatus ?? (direction === 'OUTBOUND' ? 'SENT' : 'DELIVERED');
  let result: IngestResult | null = null;
  await sql.begin(async (tx) => {
    const channelRow = await upsertChannel(tx as unknown as Sql, channel);
    if (!channelRow.isActive) return;
    const channelId = channelRow.id;
    const eventKey = provider === 'telegram-bot'
      ? `${incoming.externalChatId}:${incoming.externalMessageId}`
      : incoming.externalMessageId;
    const reserved = await tx<{ id: string }[]>`
      INSERT INTO webhook_events (id, provider, "externalId", payload, "createdAt")
      VALUES (
        ${id()}, ${provider}, ${eventKey},
        ${JSON.stringify({
          externalChatId: incoming.externalChatId,
          externalMessageId: incoming.externalMessageId,
          direction,
          timestamp: incoming.timestamp.toISOString(),
        })}::jsonb,
        NOW()
      )
      ON CONFLICT (provider, "externalId") DO NOTHING
      RETURNING id
    `;
    if (!reserved[0]) return;

    const digits = phoneDigits(incoming.phone);
    const stableContact = digits || `${channel.type.toLowerCase()}:${incoming.contactId}`;
    const phone = digits ? `+${digits}` : stableContact;
    const normalizedPhone = digits || stableContact;
    const clients = await tx<{ id: string; managerId: string | null; parentName: string }[]>`
      INSERT INTO clients (
        id, "parentName", phone, "phoneNormalized", source, "lastContactAt", "createdAt", "updatedAt"
      ) VALUES (
        ${id()}, ${incoming.contactName || phone}, ${phone}, ${normalizedPhone},
        ${channel.type}::"LeadSource", ${incoming.timestamp}, NOW(), NOW()
      )
      ON CONFLICT ("phoneNormalized") DO UPDATE SET
        "parentName" = CASE
          WHEN ${keepName} THEN clients."parentName"
          WHEN EXCLUDED."parentName" <> '' THEN EXCLUDED."parentName"
          ELSE clients."parentName"
        END,
        "lastContactAt" = GREATEST(COALESCE(clients."lastContactAt", EXCLUDED."lastContactAt"), EXCLUDED."lastContactAt"),
        "updatedAt" = NOW()
      RETURNING id, "managerId", "parentName"
    `;
    const client = clients[0];
    if (!client) throw new Error('Client upsert returned no row');

    // Parents answering a «Рассылки» reminder are existing students, not new sales leads.
    const inCampaign = direction === 'INBOUND'
      ? (await tx<{ found: boolean }[]>`
          SELECT EXISTS (
            SELECT 1 FROM broadcast_recipients
            WHERE "clientId" = ${client.id} AND "lastSentAt" > NOW() - interval '30 days'
          ) AS found
        `.catch(() => [{ found: false }]))[0]?.found === true
      : false;
    const leadId = direction === 'INBOUND'
      ? await resolveOrCreateLead(
        tx as unknown as Sql,
        client.id,
        client.managerId,
        channel.type,
        client.parentName || incoming.contactName || phone,
        phone,
        incoming.text,
        !inCampaign,
      )
      : null;

    const subject = keepName
      ? (client.parentName || phone || incoming.externalChatId)
      : (incoming.contactName || phone || incoming.externalChatId);
    const unreadDelta = direction === 'INBOUND' ? 1 : 0;
    const conversations = await tx<{ id: string; leadId: string | null }[]>`
      INSERT INTO conversations (
        id, "channelId", "externalChatId", "clientId", "leadId", "assignedUserId", subject,
        "aiEnabled", "aiMode",
        "lastMessageAt", "lastInboundAt", "unreadCount", "createdAt", "updatedAt"
      ) VALUES (
        ${id()}, ${channelId}, ${incoming.externalChatId}, ${client.id}, ${leadId}, ${client.managerId},
        ${subject}, TRUE, 'AUTO'::"AiMode", ${incoming.timestamp},
        ${direction === 'INBOUND' ? incoming.timestamp : null},
        ${unreadDelta}, NOW(), NOW()
      )
      ON CONFLICT ("channelId", "externalChatId") DO UPDATE SET
        "clientId" = EXCLUDED."clientId",
        "leadId" = COALESCE(conversations."leadId", EXCLUDED."leadId"),
        subject = COALESCE(EXCLUDED.subject, conversations.subject),
        -- A chat with a manager («Менеджер» tab, aiEnabled = FALSE) stays there: the AI never answers it.
        "aiEnabled" = conversations."aiEnabled",
        "aiMode" = CASE WHEN conversations."aiMode" = 'MANUAL'::"AiMode" OR NOT conversations."aiEnabled"
          THEN conversations."aiMode" ELSE 'AUTO'::"AiMode" END,
        "lastMessageAt" = GREATEST(conversations."lastMessageAt", EXCLUDED."lastMessageAt"),
        "lastInboundAt" = CASE
          WHEN ${direction} = 'INBOUND'
          THEN GREATEST(COALESCE(conversations."lastInboundAt", EXCLUDED."lastInboundAt"), EXCLUDED."lastInboundAt")
          ELSE conversations."lastInboundAt"
        END,
        "unreadCount" = conversations."unreadCount" + ${unreadDelta},
        status = CASE WHEN conversations."aiEnabled" THEN 'OPEN'::"ConversationStatus" ELSE 'PENDING'::"ConversationStatus" END,
        "updatedAt" = NOW()
      RETURNING id, "leadId"
    `;
    const conversation = conversations[0];
    if (!conversation) throw new Error('Conversation upsert returned no row');

    if (!conversation.leadId && leadId) {
      await tx`UPDATE conversations SET "leadId" = ${leadId}, "updatedAt" = NOW() WHERE id = ${conversation.id}`;
    }

    const messageId = id();
    const inserted = await tx<{ id: string }[]>`
      INSERT INTO messages (
        id, "conversationId", "channelId", direction, type, text, attachments,
        "externalId", status, "sentAt", "createdAt"
      ) VALUES (
        ${messageId}, ${conversation.id}, ${channelId}, ${direction}::"MessageDirection",
        ${incoming.messageType}::"MessageType", ${incoming.text},
        ${incoming.attachments.length ? JSON.stringify(incoming.attachments) : null}::jsonb,
        ${incoming.externalMessageId}, ${messageStatus}::"MessageStatus",
        ${incoming.timestamp}, ${incoming.timestamp}
      )
      ON CONFLICT ("channelId", "externalId") DO NOTHING
      RETURNING id
    `;
    await tx`
      UPDATE webhook_events SET "processedAt" = NOW()
      WHERE provider = ${provider} AND "externalId" = ${eventKey}
    `;
    if (inserted[0]) {
      result = {
        conversationId: conversation.id,
        messageId: inserted[0].id,
        text: incoming.text,
        direction,
      };
    }
  });
  return result;
}

async function findChannelId(sql: Sql, provider: string, externalChannelId: string): Promise<string | null> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM channels WHERE provider = ${provider} AND "externalChannelId" = ${externalChannelId}
  `;
  return rows[0]?.id ?? null;
}

function whatsappChannelFromMetadata(metadata: Record<string, any>): ChannelInput | null {
  const phoneNumberId = String(metadata.phone_number_id ?? '');
  if (!phoneNumberId) return null;
  return {
    type: 'WHATSAPP',
    provider: 'whatsapp-cloud',
    externalChannelId: phoneNumberId,
    name: 'WhatsApp Coexistence',
    accountLabel: metadata.display_phone_number ? String(metadata.display_phone_number) : null,
  };
}

function historyStatus(value: unknown): string {
  const status = String(value ?? '').toLowerCase();
  if (status === 'read') return 'READ';
  if (status === 'delivered') return 'DELIVERED';
  if (status === 'failed') return 'FAILED';
  if (status === 'sent' || status === 'played') return 'SENT';
  return 'SENT';
}

async function processWhatsAppContactSync(
  sql: Sql,
  channel: ChannelInput,
  value: Record<string, any>,
): Promise<void> {
  for (const itemValue of Array.isArray(value.state_sync) ? value.state_sync : []) {
    const item = obj(itemValue);
    if (String(item.type ?? '') !== 'contact') continue;
    const action = String(item.action ?? '');
    if (action === 'remove') continue;
    const contact = obj(item.contact);
    const phone = phoneDigits(String(contact.phone_number ?? ''));
    if (!phone) continue;
    const name = String(contact.full_name ?? contact.first_name ?? `+${phone}`);
    const stamped = safeDate(obj(item.metadata).timestamp);
    await sql`
      INSERT INTO clients (
        id, "parentName", phone, "phoneNormalized", source, "lastContactAt", "createdAt", "updatedAt"
      ) VALUES (
        ${id()}, ${name}, ${`+${phone}`}, ${phone},
        'WHATSAPP'::"LeadSource", ${stamped}, NOW(), NOW()
      )
      ON CONFLICT ("phoneNormalized") DO UPDATE SET
        "parentName" = CASE WHEN EXCLUDED."parentName" <> '' THEN EXCLUDED."parentName" ELSE clients."parentName" END,
        "lastContactAt" = GREATEST(COALESCE(clients."lastContactAt", EXCLUDED."lastContactAt"), EXCLUDED."lastContactAt"),
        "updatedAt" = NOW()
    `;
    await upsertChannel(sql, channel);
  }
}

async function processWhatsAppEchoes(
  sql: Sql,
  channel: ChannelInput,
  value: Record<string, any>,
): Promise<IngestResult[]> {
  const events: IngestResult[] = [];
  for (const echoValue of Array.isArray(value.message_echoes) ? value.message_echoes : []) {
    const echo = obj(echoValue);
    const to = phoneDigits(String(echo.to ?? ''));
    const externalMessageId = String(echo.id ?? '');
    if (!to || !externalMessageId) continue;
    const type = String(echo.type ?? 'text').toLowerCase();
    const content = obj(echo[type]);
    const mediaType = ['image', 'video', 'audio', 'document'].includes(type) ? type : '';
    const incoming: IncomingMessage = {
      externalChatId: to,
      externalMessageId,
      contactId: to,
      contactName: `+${to}`,
      phone: to,
      text: String(content.body ?? content.caption ?? ''),
      messageType: mediaType ? type.toUpperCase() as IncomingMessage['messageType'] : 'TEXT',
      attachments: mediaType
        ? [{
            providerMediaId: String(content.id ?? ''),
            mimeType: String(content.mime_type ?? ''),
            ...(content.filename ? { fileName: String(content.filename) } : {}),
          }]
        : [],
      timestamp: safeDate(echo.timestamp),
    };
    const ingested = await ingestMessage(sql, channel.provider, channel, incoming, {
      direction: 'OUTBOUND',
      messageStatus: 'SENT',
    });
    if (ingested) events.push(ingested);
  }
  return events;
}

async function processWhatsAppHistory(
  sql: Sql,
  channel: ChannelInput,
  value: Record<string, any>,
): Promise<IngestResult[]> {
  const events: IngestResult[] = [];
  const businessDigits = phoneDigits(String(obj(value.metadata).display_phone_number ?? ''));
  for (const historyValue of Array.isArray(value.history) ? value.history : []) {
    const history = obj(historyValue);
    if (Array.isArray(history.errors) && history.errors.length) continue;
    for (const threadValue of Array.isArray(history.threads) ? history.threads : []) {
      const thread = obj(threadValue);
      const threadId = phoneDigits(String(thread.id ?? ''));
      if (!threadId) continue;
      for (const messageValue of Array.isArray(thread.messages) ? thread.messages : []) {
        const message = obj(messageValue);
        const from = phoneDigits(String(message.from ?? ''));
        const externalMessageId = String(message.id ?? '');
        if (!from || !externalMessageId) continue;
        const outbound = businessDigits
          ? from === businessDigits
          : from !== threadId;
        const type = String(message.type ?? 'text').toLowerCase();
        const content = obj(message[type]);
        const mediaType = ['image', 'video', 'audio', 'document'].includes(type) ? type : '';
        const incoming: IncomingMessage = {
          externalChatId: threadId,
          externalMessageId,
          contactId: threadId,
          contactName: `+${threadId}`,
          phone: threadId,
          text: String(content.body ?? content.caption ?? ''),
          messageType: mediaType ? type.toUpperCase() as IncomingMessage['messageType'] : 'TEXT',
          attachments: mediaType
            ? [{
                providerMediaId: String(content.id ?? ''),
                mimeType: String(content.mime_type ?? ''),
                ...(content.filename ? { fileName: String(content.filename) } : {}),
              }]
            : [],
          timestamp: safeDate(message.timestamp),
        };
        const ingested = await ingestMessage(sql, channel.provider, channel, incoming, {
          direction: outbound ? 'OUTBOUND' : 'INBOUND',
          messageStatus: historyStatus(obj(message.history_context).status),
        });
        if (ingested) events.push(ingested);
      }
    }
  }
  return events;
}

async function processWhatsApp(sql: Sql, payload: unknown): Promise<IngestResult[]> {
  const events: IngestResult[] = [];
  const body = obj(payload);
  for (const entryValue of Array.isArray(body.entry) ? body.entry : []) {
    const entry = obj(entryValue);
    for (const changeValue of Array.isArray(entry.changes) ? entry.changes : []) {
      const change = obj(changeValue);
      const field = String(change.field ?? 'messages');
      const value = obj(change.value);

      if (field === 'account_update') {
        // ACCOUNT_OFFBOARDED is acknowledged; channel row is deactivated on explicit CRM disconnect
        // or when the next coexistence onboarding replaces the active WhatsApp channel.
        continue;
      }

      const channel = whatsappChannelFromMetadata(obj(value.metadata));
      if (!channel) continue;

      if (field === 'smb_app_state_sync') {
        await processWhatsAppContactSync(sql, channel, value);
        continue;
      }
      if (field === 'smb_message_echoes') {
        // Echoes are manager/app outbound — do not run AI on them.
        await processWhatsAppEchoes(sql, channel, value);
        continue;
      }
      if (field === 'history') {
        // Historical sync must not trigger live AUTO replies.
        await processWhatsAppHistory(sql, channel, value);
        continue;
      }

      for (const statusValue of Array.isArray(value.statuses) ? value.statuses : []) {
        const status = obj(statusValue);
        const mapping: Record<string, string> = {
          sent: 'SENT',
          delivered: 'DELIVERED',
          read: 'READ',
          failed: 'FAILED',
        };
        const messageStatus = mapping[String(status.status ?? '')];
        const externalId = String(status.id ?? '');
        if (!messageStatus || !externalId) continue;
        const channelId = await findChannelId(sql, channel.provider, channel.externalChannelId);
        if (!channelId) continue;
        const rank = { PENDING: 0, SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4 } as const;
        await sql`
          UPDATE messages SET
            status = CASE
              WHEN CASE status::text
                WHEN 'PENDING' THEN 0 WHEN 'SENT' THEN 1 WHEN 'DELIVERED' THEN 2 WHEN 'READ' THEN 3 ELSE 4
              END > ${rank[messageStatus as keyof typeof rank]}
              THEN status ELSE ${messageStatus}::"MessageStatus" END,
            error = CASE WHEN ${messageStatus} = 'FAILED' THEN 'provider_delivery_failed' ELSE NULL END
          WHERE "channelId" = ${channelId} AND "externalId" = ${externalId}
        `;
      }
      const contacts = new Map<string, string>();
      for (const contactValue of Array.isArray(value.contacts) ? value.contacts : []) {
        const contact = obj(contactValue);
        const profile = obj(contact.profile);
        if (contact.wa_id) contacts.set(String(contact.wa_id), String(profile.name ?? ''));
      }
      for (const messageValue of Array.isArray(value.messages) ? value.messages : []) {
        const incoming = parseWhatsAppMessage(
          obj(messageValue),
          contacts.get(String(obj(messageValue).from ?? '')) ?? '',
        );
        if (!incoming) continue;
        const ingested = await ingestMessage(sql, channel.provider, channel, incoming);
        if (ingested) events.push(ingested);
      }
    }
  }
  return events;
}

async function processTelegram(env: Env, sql: Sql, payload: unknown): Promise<IngestResult[]> {
  const body = obj(payload);
  const message = obj(body.message ?? body.edited_message);
  if (!Object.keys(message).length || message.from?.is_bot) return [];
  const incoming = parseTelegramMessage(message);
  if (!incoming) return [];
  // Staff linking the CRM alerts (/start link_…) or writing from a linked staff chat: not a client.
  if (await handleStaffTelegramMessage(env, sql, incoming.externalChatId, incoming.text)) return [];
  const externalChannelId = env.TELEGRAM_BOT_ID?.trim() || 'configured-bot';
  const ingested = await ingestMessage(sql, 'telegram-bot', {
    type: 'TELEGRAM',
    provider: 'telegram-bot',
    externalChannelId,
    name: 'Telegram Bot',
    accountLabel: env.TELEGRAM_BOT_USERNAME ? `@${env.TELEGRAM_BOT_USERNAME.replace(/^@/, '')}` : null,
  }, incoming);
  return ingested ? [ingested] : [];
}

async function processInstagram(sql: Sql, payload: unknown): Promise<IngestResult[]> {
  const events: IngestResult[] = [];
  const body = obj(payload);
  if (body.object !== 'instagram' && body.object !== 'page') return events;
  for (const entryValue of Array.isArray(body.entry) ? body.entry : []) {
    const entry = obj(entryValue);
    const externalChannelId = String(entry.id ?? '');
    if (!externalChannelId) continue;
    const channel: ChannelInput = {
      type: 'INSTAGRAM',
      provider: 'meta',
      externalChannelId,
      name: 'Instagram',
      accountLabel: null,
    };
    for (const eventValue of Array.isArray(entry.messaging) ? entry.messaging : []) {
      const incoming = parseInstagramMessage(obj(eventValue));
      if (!incoming) continue;
      const ingested = await ingestMessage(sql, 'meta', channel, incoming);
      if (ingested) events.push(ingested);
    }
  }
  return events;
}

type OutboundRow = {
  id: string;
  channelId: string;
  conversationId: string;
  channelType: string;
  provider: string;
  externalChatId: string;
  text: string;
  messageType: string;
  attachments: unknown;
  status: string;
};

type OutboundRowWithCreds = OutboundRow & { credentialsEncrypted: string | null };

async function processOutbound(env: Env, sql: Sql, messageId: string): Promise<void> {
  const rows = await sql<OutboundRowWithCreds[]>`
    SELECT m.id, m."channelId", m."conversationId", ch.type::text AS "channelType", ch.provider,
      ch."credentialsEncrypted",
      co."externalChatId" AS "externalChatId", m.text, m.type::text AS "messageType", m.attachments,
      m.status::text AS status
    FROM messages m
    JOIN channels ch ON ch.id = m."channelId"
    JOIN conversations co ON co.id = m."conversationId"
    WHERE m.id = ${messageId}
    LIMIT 1
  `;
  const message = rows[0];
  if (!message || message.status !== 'PENDING') return;
  if (message.channelType === 'WHATSAPP' && message.provider === 'baileys') {
    // Sent by the office computer: wake it up; while it is off the message waits as PENDING.
    await notifyBridgeOutbox(env);
    return;
  }
  if (message.channelType === 'INSTAGRAM' && message.provider === 'ig-bridge') {
    // Sent by the office computer (Instagram bridge); waits as PENDING while it is off.
    await notifyIgBridgeOutbox(env);
    return;
  }
  const providerMatches =
    (message.channelType === 'WHATSAPP' && message.provider === 'whatsapp-cloud') ||
    (message.channelType === 'TELEGRAM' && message.provider === 'telegram-bot');
  if (!providerMatches) throw new Error('Outbound channel is not configured for Cloud/Bot API');

  let whatsappCredentials = null;
  if (message.channelType === 'WHATSAPP') {
    const stored = await decryptCredentials<WhatsAppCloudCredentials>(
      env,
      message.credentialsEncrypted,
    );
    if (stored?.accessToken && stored.phoneNumberId) {
      whatsappCredentials = {
        accessToken: stored.accessToken,
        phoneNumberId: stored.phoneNumberId,
      };
    }
  }

  const result = await sendCloudMessage(
    env,
    {
      channelType: message.channelType,
      externalChatId: message.externalChatId,
      text: message.text,
      messageType: message.messageType,
      attachments: message.attachments,
    },
    fetch,
    whatsappCredentials,
  );
  await sql`
    UPDATE messages SET "externalId" = ${result.externalId},
      status = 'SENT'::"MessageStatus", error = NULL, "sentAt" = NOW()
    WHERE id = ${message.id} AND status = 'PENDING'::"MessageStatus"
  `;
  await notifyMessageStatus(env, String(message.conversationId), message.id, 'SENT');
}

async function processQueueBody(env: Env, body: MessagingQueueBody): Promise<void> {
  if (body.type === 'outbound-message') {
    await withSql(env, undefined, (sql) => processOutbound(env, sql, body.messageId));
    return;
  }
  if (body.type === 'lead-outreach') {
    await withSql(env, undefined, (sql) => runLeadOutreach(env, sql, body.leadId));
    return;
  }
  if (body.provider === 'baileys') {
    await withSql(env, undefined, (sql) => processBridgeMessages(env, sql, body.payload));
    return;
  }
  if (body.provider === 'ig-bridge') {
    await withSql(env, undefined, (sql) => processIgBridgeMessages(env, sql, body.payload));
    return;
  }
  // One DB session: ingest + AI reply (faster than two Hyperdrive round-trips).
  await withSql(env, undefined, async (sql) => {
    const events = body.provider === 'whatsapp'
      ? await processWhatsApp(sql, body.payload)
      : body.provider === 'telegram'
        ? await processTelegram(env, sql, body.payload)
        : await processInstagram(sql, body.payload);
    // Show new messages in the CRM right away, before the (slower) AI reply.
    await Promise.all(events.map((event) => notifyMessageStored(env, sql, event.messageId)));
    for (const event of events) {
      if (event.direction !== 'INBOUND' || !event.text.trim()) continue;
      try {
        await runInboundAiPipeline(env, sql, event);
      } catch {
        // AI failures must not fail webhook ack / retry forever.
      }
    }
  });
}

type QueueMessage<T> = {
  body: T;
  attempts?: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
};

export async function handleMessagingQueue(
  batch: { messages: readonly QueueMessage<MessagingQueueBody>[] },
  env: Env,
): Promise<void> {
  await Promise.all(batch.messages.map(async (message) => {
    const body = message.body;
    try {
      await processQueueBody(env, body);
      message.ack();
    } catch {
      if (body.type === 'outbound-message' && (message.attempts ?? 1) >= 5) {
        try {
          await withSql(env, undefined, async (sql) => {
            await sql`
              UPDATE messages SET status = 'FAILED'::"MessageStatus",
                error = 'provider_send_failed'
              WHERE id = ${body.messageId} AND status = 'PENDING'::"MessageStatus"
            `;
          });
          message.ack();
        } catch {
          message.retry({ delaySeconds: 60 });
        }
        return;
      }
      message.retry({ delaySeconds: Math.min(60, 2 ** Math.max(0, (message.attempts ?? 1) - 1)) });
    }
  }));
}
