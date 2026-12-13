import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendTelegramBotMessage, sendWhatsAppCloudMessage } from '../src/modules/messaging/providers';

describe('Cloud/Bot messaging providers', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends WhatsApp Cloud API messages to the Graph send endpoint with a bearer secret', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ messages: [{ id: 'wamid.123' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await sendWhatsAppCloudMessage({
      WHATSAPP_CLOUD_ACCESS_TOKEN: 'wa-cloud-secret',
      WHATSAPP_PHONE_NUMBER_ID: '123456789',
      META_GRAPH_API_VERSION: 'v21.0',
    } as Env, {
      channelType: 'WHATSAPP',
      externalChatId: '+1 (555) 123-4567',
      text: 'Hello',
      messageType: 'TEXT',
      attachments: [],
    });

    expect(result).toEqual({ externalId: 'wamid.123' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v21.0/123456789/messages',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer wa-cloud-secret' }),
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: '15551234567',
          type: 'text',
          text: { body: 'Hello' },
        }),
      }),
    );
  });

  it('sends Telegram messages only via Bot API and does not surface the token in errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 42 } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await sendTelegramBotMessage({ TELEGRAM_BOT_TOKEN: '123:bot-secret' } as Env, {
      channelType: 'TELEGRAM',
      externalChatId: '987654',
      text: 'Hello bot',
      messageType: 'TEXT',
      attachments: [],
    });

    expect(result).toEqual({ externalId: '42' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.telegram.org/bot123:bot-secret/sendMessage',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ chat_id: '987654', text: 'Hello bot' }),
      }),
    );

    fetchMock.mockResolvedValueOnce(Response.json({ ok: false, description: 'bad token' }, { status: 401 }));
    await expect(sendTelegramBotMessage({ TELEGRAM_BOT_TOKEN: '123:bot-secret' } as Env, {
      channelType: 'TELEGRAM',
      externalChatId: '987654',
      text: 'Hello bot',
      messageType: 'TEXT',
      attachments: [],
    })).rejects.toThrow('HTTP 401');
  });

  it('fails closed when outbound provider secrets are missing', async () => {
    await expect(sendWhatsAppCloudMessage({} as Env, {
      channelType: 'WHATSAPP',
      externalChatId: '15551234567',
      text: 'Hello',
      messageType: 'TEXT',
      attachments: [],
    })).rejects.toThrow('not configured');
    await expect(sendTelegramBotMessage({} as Env, {
      channelType: 'TELEGRAM',
      externalChatId: '42',
      text: 'Hello',
      messageType: 'TEXT',
      attachments: [],
    })).rejects.toThrow('not configured');
  });
});
