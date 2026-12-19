import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApp, makeEnv, request } from './helpers';

const queue = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run(async (strings: TemplateStringsArray) => {
        if (strings.join(' ').includes('FROM channels')) return [];
        return [];
      }),
  };
});

const APP_SECRET = 'test-meta-app-secret';
const VERIFY_TOKEN = 'test-meta-verify-token';
const TELEGRAM_SECRET = 'test-telegram-webhook-secret';

async function metaSignature(rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(APP_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)),
  );
  return `sha256=${[...signature].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

describe('messaging webhook routes', () => {
  beforeEach(() => {
    queue.send.mockReset().mockResolvedValue(undefined);
  });

  const env = (overrides: Partial<Env> = {}) =>
    makeEnv({
      META_APP_SECRET: APP_SECRET,
      META_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN,
      TELEGRAM_BOT_TOKEN: 'bot-token-for-test',
      TELEGRAM_WEBHOOK_SECRET: TELEGRAM_SECRET,
      MESSAGE_WEBHOOK_QUEUE: queue,
      ...overrides,
    });

  it('validates the Meta challenge token on WhatsApp and Instagram GET webhooks', async () => {
    const app = makeApp();
    const query = `?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=challenge-123`;
    for (const path of ['/api/v1/webhooks/whatsapp', '/api/v1/webhooks/meta/instagram']) {
      const response = await request(app, `${path}${query}`, {}, env());
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('challenge-123');
    }
    const invalid = await request(
      app,
      `/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=x`,
      {},
      env(),
    );
    expect(invalid.status).toBe(403);
  });

  it('checks Meta HMAC against the exact raw bytes before enqueueing', async () => {
    const app = makeApp();
    const rawBody = '{ "object":"whatsapp_business_account", "entry":[] }\n';
    const signature = await metaSignature(rawBody);
    const response = await request(app, '/api/v1/webhooks/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature },
      body: rawBody,
    }, env());

    expect(response.status).toBe(200);
    expect(queue.send).toHaveBeenCalledWith({
      type: 'inbound-webhook',
      provider: 'whatsapp',
      payload: { object: 'whatsapp_business_account', entry: [] },
    });
    expect(JSON.stringify(queue.send.mock.calls[0])).not.toContain(APP_SECRET);

    const tampered = await request(app, '/api/v1/messaging/instagram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature },
      body: rawBody.trim(),
    }, env());
    expect(tampered.status).toBe(401);
    expect(queue.send).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed and absent Meta signatures', async () => {
    const app = makeApp();
    for (const signature of [undefined, 'sha256=bad', `sha256=${'a'.repeat(64)}`]) {
      const response = await request(app, '/api/v1/webhooks/meta/instagram', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(signature ? { 'x-hub-signature-256': signature } : {}),
        },
        body: '{}',
      }, env());
      expect(response.status).toBe(401);
    }
    expect(queue.send).not.toHaveBeenCalled();
  });

  it('requires Telegram webhook secret and queues only authenticated updates', async () => {
    const app = makeApp();
    const body = JSON.stringify({ update_id: 5, message: { message_id: 8 } });
    const accepted = await request(app, '/api/v1/webhooks/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': TELEGRAM_SECRET },
      body,
    }, env());
    expect(accepted.status).toBe(200);
    expect(queue.send).toHaveBeenCalledWith({
      type: 'inbound-webhook',
      provider: 'telegram',
      payload: { update_id: 5, message: { message_id: 8 } },
    });

    const rejected = await request(app, '/api/v1/webhooks/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
      body,
    }, env());
    expect(rejected.status).toBe(401);
    expect(queue.send).toHaveBeenCalledTimes(1);
  });

  it('does not acknowledge authenticated webhooks when the durable queue is missing or unavailable', async () => {
    const app = makeApp();
    const rawBody = '{"object":"instagram","entry":[]}';
    const signature = await metaSignature(rawBody);
    const missingQueue = await request(app, '/api/v1/webhooks/meta/instagram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature },
      body: rawBody,
    }, env({ MESSAGE_WEBHOOK_QUEUE: undefined }));
    expect(missingQueue.status).toBe(503);

    queue.send.mockRejectedValueOnce(new Error('queue unavailable'));
    const failedQueue = await request(app, '/api/v1/webhooks/meta/instagram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature },
      body: rawBody,
    }, env());
    expect(failedQueue.status).toBe(503);
  });
});
