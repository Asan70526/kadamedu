import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleMessagingQueue } from '../src/modules/messaging/queue';

const mocks = vi.hoisted(() => ({
  sqlCalls: [] as string[],
  duplicateEvent: false,
  messageRow: {
    id: 'message-1',
    channelId: 'channel-1',
    channelType: 'WHATSAPP',
    provider: 'whatsapp-cloud',
    externalChatId: '+15551234567',
    text: 'Queued message',
    messageType: 'TEXT',
    attachments: null,
    status: 'PENDING',
  } as Record<string, unknown>,
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  const sql: any = async (strings: TemplateStringsArray) => {
    const query = strings.join(' ');
    mocks.sqlCalls.push(query);
    if (query.includes('INSERT INTO channels')) return [{ id: 'channel-1', isActive: true }];
    if (query.includes('INSERT INTO webhook_events')) {
      return mocks.duplicateEvent ? [] : [{ id: 'event-1' }];
    }
    if (query.includes('INSERT INTO clients')) {
      return [{ id: 'client-1', managerId: null, parentName: 'Parent' }];
    }
    if (query.includes('INSERT INTO conversations')) {
      return [{ id: 'conversation-1', leadId: 'lead-1' }];
    }
    if (query.includes('INSERT INTO messages') && query.includes('RETURNING')) {
      return [{ id: 'message-inbound-1' }];
    }
    if (query.includes('FROM messages m') && query.includes('JOIN conversations co')) {
      return [mocks.messageRow];
    }
    return [];
  };
  sql.begin = async (callback: (transaction: unknown) => Promise<unknown>) => callback(sql);
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run(sql),
  };
});

describe('messaging queue consumer', () => {
  beforeEach(() => {
    mocks.sqlCalls = [];
    mocks.duplicateEvent = false;
    mocks.messageRow = {
      id: 'message-1',
      channelId: 'channel-1',
      channelType: 'WHATSAPP',
      provider: 'whatsapp-cloud',
      externalChatId: '+15551234567',
      text: 'Queued message',
      messageType: 'TEXT',
      attachments: null,
      status: 'PENDING',
    };
  });
  afterEach(() => vi.unstubAllGlobals());

  it('dispatches durable outbound work to WhatsApp Cloud API and acknowledges after status update', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ messages: [{ id: 'wamid.sent' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const ack = vi.fn();
    const retry = vi.fn();
    await handleMessagingQueue({
      messages: [{
        body: { type: 'outbound-message', messageId: 'message-1' },
        attempts: 1,
        ack,
        retry,
      }],
    }, {
      WHATSAPP_CLOUD_ACCESS_TOKEN: 'cloud-token',
      WHATSAPP_PHONE_NUMBER_ID: 'phone-number-id',
    } as Env);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://graph.facebook.com/v21.0/phone-number-id/messages',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer cloud-token' }),
      }),
    );
    expect(mocks.sqlCalls.some((query) => query.includes('UPDATE messages SET "externalId"'))).toBe(true);
    expect(ack).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
  });

  it('retries failed provider sends and marks terminal attempts failed without exposing provider errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ error: { message: 'token cloud-token rejected' } }, { status: 503 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const retry = vi.fn();
    const ack = vi.fn();
    await handleMessagingQueue({
      messages: [{
        body: { type: 'outbound-message', messageId: 'message-1' },
        attempts: 1,
        ack,
        retry,
      }],
    }, {
      WHATSAPP_CLOUD_ACCESS_TOKEN: 'cloud-token',
      WHATSAPP_PHONE_NUMBER_ID: 'phone-number-id',
    } as Env);
    expect(retry).toHaveBeenCalledWith({ delaySeconds: 1 });
    expect(ack).not.toHaveBeenCalled();

    mocks.sqlCalls = [];
    const terminalAck = vi.fn();
    const terminalRetry = vi.fn();
    await handleMessagingQueue({
      messages: [{
        body: { type: 'outbound-message', messageId: 'message-1' },
        attempts: 5,
        ack: terminalAck,
        retry: terminalRetry,
      }],
    }, {
      WHATSAPP_CLOUD_ACCESS_TOKEN: 'cloud-token',
      WHATSAPP_PHONE_NUMBER_ID: 'phone-number-id',
    } as Env);
    expect(mocks.sqlCalls.some((query) => query.includes("status = 'FAILED'"))).toBe(true);
    expect(terminalAck).toHaveBeenCalledOnce();
    expect(terminalRetry).not.toHaveBeenCalled();
  });

  it('ingests signed-upstream WhatsApp messages transactionally and deduplicates repeated message IDs', async () => {
    const makeMessage = () => ({
      body: {
        type: 'inbound-webhook' as const,
        provider: 'whatsapp' as const,
        payload: {
          object: 'whatsapp_business_account',
          entry: [{
            changes: [{
              value: {
                metadata: { phone_number_id: 'phone-number-id', display_phone_number: '+1 555 000 0000' },
                contacts: [{ wa_id: '15551234567', profile: { name: 'Parent' } }],
                messages: [{
                  from: '15551234567',
                  id: 'wamid.inbound-1',
                  timestamp: '1794231000',
                  type: 'text',
                  text: { body: 'Hello from WhatsApp' },
                }],
              },
            }],
          }],
        },
      },
      attempts: 1,
      ack: vi.fn(),
      retry: vi.fn(),
    });
    const first = makeMessage();
    await handleMessagingQueue({ messages: [first] }, {} as Env);
    expect(first.ack).toHaveBeenCalledOnce();
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO clients'))).toBe(true);
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO conversations'))).toBe(true);
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO messages'))).toBe(true);

    mocks.sqlCalls = [];
    mocks.duplicateEvent = true;
    const duplicate = makeMessage();
    await handleMessagingQueue({ messages: [duplicate] }, {} as Env);
    expect(duplicate.ack).toHaveBeenCalledOnce();
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO webhook_events'))).toBe(true);
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO clients'))).toBe(false);
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO messages'))).toBe(false);
  });

  it('ingests coexistence smb_message_echoes as outbound CRM messages', async () => {
    const ack = vi.fn();
    await handleMessagingQueue({
      messages: [{
        body: {
          type: 'inbound-webhook',
          provider: 'whatsapp',
          payload: {
            object: 'whatsapp_business_account',
            entry: [{
              changes: [{
                field: 'smb_message_echoes',
                value: {
                  metadata: {
                    phone_number_id: 'phone-number-id',
                    display_phone_number: '15550001111',
                  },
                  message_echoes: [{
                    from: '15550001111',
                    to: '15551234567',
                    id: 'wamid.echo-1',
                    timestamp: '1794232000',
                    type: 'text',
                    text: { body: 'Sent from Business app' },
                  }],
                },
              }],
            }],
          },
        },
        attempts: 1,
        ack,
        retry: vi.fn(),
      }],
    }, {} as Env);

    expect(ack).toHaveBeenCalledOnce();
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO clients'))).toBe(true);
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO conversations'))).toBe(true);
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO messages'))).toBe(true);
  });

  it('syncs coexistence contacts from smb_app_state_sync without deleting CRM clients on remove', async () => {
    const ack = vi.fn();
    await handleMessagingQueue({
      messages: [{
        body: {
          type: 'inbound-webhook',
          provider: 'whatsapp',
          payload: {
            object: 'whatsapp_business_account',
            entry: [{
              changes: [{
                field: 'smb_app_state_sync',
                value: {
                  metadata: {
                    phone_number_id: 'phone-number-id',
                    display_phone_number: '15550001111',
                  },
                  state_sync: [
                    {
                      type: 'contact',
                      action: 'add',
                      contact: {
                        full_name: 'Parent One',
                        phone_number: '15557654321',
                      },
                      metadata: { timestamp: '1794233000' },
                    },
                    {
                      type: 'contact',
                      action: 'remove',
                      contact: { phone_number: '15550000000' },
                      metadata: { timestamp: '1794233001' },
                    },
                  ],
                },
              }],
            }],
          },
        },
        attempts: 1,
        ack,
        retry: vi.fn(),
      }],
    }, {} as Env);

    expect(ack).toHaveBeenCalledOnce();
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO clients'))).toBe(true);
    expect(mocks.sqlCalls.some((query) => query.includes('DELETE FROM clients'))).toBe(false);
  });
});
