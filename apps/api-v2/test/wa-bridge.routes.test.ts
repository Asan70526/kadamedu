import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({ queryRows: vi.fn() }));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run(mocks.queryRows),
  };
});

describe('wa-bridge routes', () => {
  const app = createApp();
  const secret = 'bridge-secret-for-tests-0123456789';
  const env = (overrides: Partial<Env> = {}) =>
    makeEnv({ LOCAL_DATABASE_URL: 'postgresql://local/test', WA_BRIDGE_SECRET: secret, ...overrides });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryRows.mockResolvedValue([]);
  });

  it('rejects calls without the bridge key', async () => {
    const res = await request(app, '/api/v1/wa-bridge/outbox', {}, env());
    expect(res.status).toBe(401);
    const wrong = await request(app, '/api/v1/wa-bridge/outbox', {
      headers: { Authorization: 'Bearer nope' },
    }, env());
    expect(wrong.status).toBe(401);
    expect(mocks.queryRows).not.toHaveBeenCalled();
  });

  it('is unavailable until WA_BRIDGE_SECRET is configured', async () => {
    const res = await request(app, '/api/v1/wa-bridge/outbox', {
      headers: { Authorization: `Bearer ${secret}` },
    }, env({ WA_BRIDGE_SECRET: undefined }));
    expect(res.status).toBe(503);
  });

  it('hands out queued replies with the chat id', async () => {
    mocks.queryRows.mockResolvedValueOnce([{
      id: 'cmsg1', conversationId: 'cconv1', externalChatId: '77000000000@s.whatsapp.net',
      text: 'Здравствуйте', type: 'TEXT', attachments: null,
    }]);
    const res = await request(app, '/api/v1/wa-bridge/outbox', {
      headers: { Authorization: `Bearer ${secret}` },
    }, env());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      messages: [{ id: 'cmsg1', externalChatId: '77000000000@s.whatsapp.net' }],
    });
  });

  it('queues inbound batches for processing', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const batch = {
      channelJid: '77082404850@s.whatsapp.net',
      messages: [{
        id: 'ABC123', chatJid: '77000000000@s.whatsapp.net', phone: '77000000000', name: 'Айгерим',
        fromMe: false, text: 'Сколько стоит робототехника?', type: 'TEXT', timestamp: 1_800_000_000,
      }],
    };
    const res = await request(app, '/api/v1/wa-bridge/messages', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
    }, env({ MESSAGE_WEBHOOK_QUEUE: { send } as unknown as Env['MESSAGE_WEBHOOK_QUEUE'] }));
    expect(res.status).toBe(200);
    expect(send).toHaveBeenCalledWith({ type: 'inbound-webhook', provider: 'baileys', payload: batch });
  });
});
