export type OutboundProviderInput = {
  channelType: string;
  externalChatId: string;
  text: string;
  messageType: string;
  attachments: unknown;
};

type SendResult = { externalId: string };

type Attachment = {
  url?: string;
  mimeType?: string;
  fileName?: string;
};

function attachmentsOf(value: unknown): Attachment[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is Attachment => Boolean(item) && typeof item === 'object');
  }
  return [];
}

function messageText(input: OutboundProviderInput): string {
  return input.text.trim();
}

async function responseJson(response: Response): Promise<Record<string, any>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === 'object' ? value as Record<string, any> : {};
  } catch {
    return {};
  }
}

export type WhatsAppSendCredentials = {
  accessToken: string;
  phoneNumberId: string;
};

export async function sendWhatsAppCloudMessage(
  env: Env,
  input: OutboundProviderInput,
  fetcher: typeof fetch = fetch,
  credentials?: WhatsAppSendCredentials | null,
): Promise<SendResult> {
  const token = credentials?.accessToken?.trim() || env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim();
  const phoneNumberId =
    credentials?.phoneNumberId?.trim() || env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !phoneNumberId) {
    throw new Error('WhatsApp Cloud API credentials are not configured');
  }

  const to = input.externalChatId.replace(/\D/g, '');
  if (!to) throw new Error('WhatsApp recipient is invalid');

  const attachment = attachmentsOf(input.attachments)[0];
  const typeByMime: Record<string, string> = {
    IMAGE: 'image',
    VIDEO: 'video',
    AUDIO: 'audio',
    DOCUMENT: 'document',
  };
  const mediaType = typeByMime[input.messageType.toUpperCase()];
  let message: Record<string, unknown>;
  if (attachment?.url && mediaType) {
    const media: Record<string, unknown> = { link: attachment.url };
    if (mediaType === 'document' && attachment.fileName) media.filename = attachment.fileName;
    if (mediaType !== 'audio' && messageText(input)) media.caption = messageText(input);
    message = { type: mediaType, [mediaType]: media };
  } else if (messageText(input)) {
    message = { type: 'text', text: { body: messageText(input) } };
  } else {
    throw new Error('WhatsApp message has no sendable content');
  }

  const version = /^v\d+\.\d+$/.test(env.META_GRAPH_API_VERSION?.trim() ?? '')
    ? env.META_GRAPH_API_VERSION!.trim()
    : 'v21.0';
  const response = await fetcher(
    `https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, ...message }),
    },
  );
  const body = await responseJson(response);
  const externalId = body.messages?.[0]?.id;
  if (!response.ok || typeof externalId !== 'string' || !externalId) {
    throw new Error(`WhatsApp Cloud API send failed (HTTP ${response.status})`);
  }
  return { externalId };
}

/** Show «печатает…» in Telegram while the AI prepares a reply. Best-effort, never throws. */
export async function sendTelegramTyping(
  env: Env,
  chatId: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !chatId) return;
  try {
    await fetcher(`https://api.telegram.org/bot${token}/sendChatAction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, action: 'typing' }),
    });
  } catch {
    // cosmetic only
  }
}

export async function sendTelegramBotMessage(
  env: Env,
  input: OutboundProviderInput,
  fetcher: typeof fetch = fetch,
): Promise<SendResult> {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error('Telegram Bot API token is not configured');

  const attachment = attachmentsOf(input.attachments)[0];
  const mime = attachment?.mimeType?.toLowerCase() ?? '';
  const method = attachment?.url
    ? mime.startsWith('image/') ? 'sendPhoto'
      : mime.startsWith('video/') ? 'sendVideo'
        : mime.startsWith('audio/') ? 'sendAudio' : 'sendDocument'
    : 'sendMessage';
  const field = method === 'sendPhoto' ? 'photo'
    : method === 'sendVideo' ? 'video'
      : method === 'sendAudio' ? 'audio'
        : method === 'sendDocument' ? 'document' : null;
  const payload: Record<string, unknown> = {
    chat_id: input.externalChatId,
  };
  if (field && attachment?.url) {
    payload[field] = attachment.url;
    const caption = messageText(input);
    if (caption) payload.caption = caption;
    if (field === 'document' && attachment.fileName) payload.caption = caption || attachment.fileName;
  } else {
    const text = messageText(input);
    if (!text) throw new Error('Telegram message has no sendable content');
    payload.text = text;
  }

  const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await responseJson(response);
  const externalId = body.result?.message_id;
  if (!response.ok || body.ok !== true || externalId == null) {
    throw new Error(`Telegram Bot API send failed (HTTP ${response.status})`);
  }
  return { externalId: String(externalId) };
}

export async function sendCloudMessage(
  env: Env,
  input: OutboundProviderInput,
  fetcher: typeof fetch = fetch,
  whatsappCredentials?: WhatsAppSendCredentials | null,
): Promise<SendResult> {
  if (input.channelType === 'WHATSAPP') {
    return sendWhatsAppCloudMessage(env, input, fetcher, whatsappCredentials);
  }
  if (input.channelType === 'TELEGRAM') {
    return sendTelegramBotMessage(env, input, fetcher);
  }
  throw new Error('This channel does not have a Cloud/Bot API outbound provider');
}
