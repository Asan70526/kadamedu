import { Hono } from 'hono';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../src/env';
import { errorHandler } from '../src/middleware/error';
import { createChannelRoutes } from '../src/modules/channels/routes';
import { makeEnv } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  queryRows: [] as Array<Record<string, unknown>>,
  updatedChannel: {} as Record<string, unknown>,
  sqlCalls: [] as string[],
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) => {
      const sql = (strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        mocks.sqlCalls.push(query);
        if (query.includes('UPDATE channels')) return Promise.resolve([mocks.updatedChannel]);
        const safeRows = mocks.queryRows.map((row) =>
          Object.fromEntries(
            Object.entries(row).filter(([key]) => key !== 'credentialsEncrypted'),
          ),
        );
        if (query.includes('FROM channels ch')) return Promise.resolve(safeRows);
        if (query.includes('FROM channels')) {
          if (query.includes('SELECT id FROM channels')) return Promise.resolve([{ id: 'channel-1' }]);
          return Promise.resolve(safeRows);
        }
        return Promise.resolve([]);
      };
      return run(sql);
    },
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const SUB = '11111111-1111-4111-8111-111111111111';
const privateChannel = {
  id: 'channel-1',
  type: 'WHATSAPP',
  name: 'WhatsApp Support',
  status: 'CONNECTED',
  statusMessage: 'connected',
  accountLabel: 'Support line',
  provider: 'baileys',
  externalChannelId: 'external-1',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  credentialsEncrypted: 'must-not-be-returned',
};

describe('channel routes', () => {
  let app: Hono<AppEnv>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'channels-routes-test';
    jwk.alg = 'RS256';
    app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route(
      '/api/v1',
      createChannelRoutes({ keySet: createLocalJWKSet({ keys: [jwk] }) }),
    );
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'channels-routes-test' })
      .setSubject(SUB)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(pair.privateKey);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryRows = [{ ...privateChannel, _count: { conversations: 4, messages: 12 } }];
    mocks.updatedChannel = {
      ...Object.fromEntries(
        Object.entries(privateChannel).filter(([key]) => key !== 'credentialsEncrypted'),
      ),
      name: 'Updated WhatsApp',
    };
    mocks.resolveCrmUserByAuthSub.mockImplementation(async () => ({
      id: 'cmusercuid000000000000001',
      email: 'channel-user@kadamedu.local',
      name: 'Channel User',
      role: 'ADMIN',
      branchId: null,
      avatarUrl: null,
      permissions: [],
    }));
  });

  const env = () =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      SUPABASE_JWKS_URL: 'https://example.test/jwks.json',
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    });
  const headers = () => ({ Authorization: `Bearer ${token}` });

  async function request(path: string, init: RequestInit = {}, role = 'ADMIN') {
    mocks.resolveCrmUserByAuthSub.mockImplementation(async () => ({
      id: 'cmusercuid000000000000001',
      email: 'channel-user@kadamedu.local',
      name: 'Channel User',
      role,
      branchId: null,
      avatarUrl: null,
      permissions: [],
    }));
    return app.request(path, init, env());
  }

  it('lists channels with conversation/message counts and never returns encrypted credentials', async () => {
    const response = await request('/api/v1/channels', { headers: headers() });

    expect(response.status).toBe(200);
    const body = (await response.json()) as Array<Record<string, unknown>>;
    expect(body[0]).toMatchObject({
      id: 'channel-1',
      _count: { conversations: 4, messages: 12 },
    });
    expect(body[0]).not.toHaveProperty('credentialsEncrypted');
    expect(mocks.sqlCalls.join(' ')).toContain('ORDER BY ch."isActive" DESC, ch."createdAt" ASC');
    expect(mocks.sqlCalls.join(' ')).not.toContain('credentialsEncrypted');
  });

  it('returns grouped integration status in the Nest-compatible response shape', async () => {
    const response = await request('/api/v1/channels/status', { headers: headers() });

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, any>;
    expect(body).toMatchObject({
      configured: true,
      byType: [
        {
          type: 'WHATSAPP',
          configured: true,
          provider: 'baileys',
          accountLabel: 'Support line',
          total: 1,
          connected: 1,
        },
        { type: 'TELEGRAM', configured: false, total: 0, connected: 0 },
        { type: 'INSTAGRAM', configured: false, total: 0, connected: 0 },
      ],
      channels: { total: 1, connected: 1, error: 0 },
    });
    expect(body.channelList[0]).not.toHaveProperty('credentialsEncrypted');
    expect(body.byType[0].channels[0]).not.toHaveProperty('credentialsEncrypted');
    expect(mocks.sqlCalls.join(' ')).not.toContain('credentialsEncrypted');
  });

  it('updates channel name/active state and writes an audit record', async () => {
    const response = await request(
      '/api/v1/channels/channel-1',
      {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify({ name: 'Updated WhatsApp', isActive: false }),
      },
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ id: 'channel-1', name: 'Updated WhatsApp' });
    expect(body).not.toHaveProperty('credentialsEncrypted');
    expect(mocks.sqlCalls.some((query) => query.includes('UPDATE channels'))).toBe(true);
    expect(mocks.sqlCalls.some((query) => query.includes('INSERT INTO activities'))).toBe(true);
    expect(mocks.sqlCalls.join(' ')).not.toContain('credentialsEncrypted');
  });

  it('enforces the distinct read and integration-management permissions', async () => {
    const listResponse = await request('/api/v1/channels', { headers: headers() }, 'SUPERVISOR');
    const statusResponse = await request('/api/v1/channels/status', { headers: headers() }, 'SUPERVISOR');
    const updateResponse = await request(
      '/api/v1/channels/channel-1',
      {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      },
      'SUPERVISOR',
    );

    expect(listResponse.status).toBe(200);
    expect(statusResponse.status).toBe(403);
    expect(updateResponse.status).toBe(403);
  });
});
