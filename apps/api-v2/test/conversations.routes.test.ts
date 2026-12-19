import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  queryRows: vi.fn(),
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run(mocks.queryRows),
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const SUB = '11111111-1111-4111-8111-111111111111';
const conversation = {
  id: 'cconversation1',
  channelId: 'cchannel1',
  clientId: 'cclient1',
  status: 'OPEN',
  aiMode: 'AUTO',
  unreadCount: 1,
  assignedUserId: null,
  lastMessageAt: new Date('2026-01-01T00:00:00.000Z'),
  channel: { id: 'cchannel1', type: 'WHATSAPP', name: 'WhatsApp', status: 'CONNECTED', provider: 'cloud', isActive: true },
  client: { id: 'cclient1', parentName: 'Parent', phone: '+77000000000', language: 'RU', tags: [] },
  lead: null,
  assignedUser: null,
  lastMessage: { text: 'Здравствуйте', isInternalNote: false, createdAt: new Date('2026-01-01T00:00:00.000Z') },
};

describe('conversations routes', () => {
  let app: ReturnType<typeof createApp>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'conversations-routes-test';
    jwk.alg = 'RS256';
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'conversations-routes-test' })
      .setSubject(SUB)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(pair.privateKey);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cmusercuid000000000000001',
      email: 'admin@kadamedu.local',
      name: 'Admin',
      role: 'ADMIN',
      branchId: null,
      avatarUrl: null,
      permissions: [],
    });
    mocks.queryRows.mockImplementation(async (strings: TemplateStringsArray) => {
      const query = strings.join(' ');
      if (query.includes('LEFT JOIN LATERAL')) return [conversation];
      if (query.includes('FROM conversations c') && query.includes('JOIN channels ch') && query.includes('WHERE c.id')) {
        return [{
          ...conversation,
          // Legacy personal session that API v2 cannot send through.
          channel: { ...conversation.channel, type: 'TELEGRAM', provider: 'gramjs' },
        }];
      }
      if (query.includes('SELECT count(*)::int AS total')) return [{ total: 1 }];
      if (query.includes('count(*) FILTER')) {
        return [{ status: 'OPEN', total: 3, unread: 2, unassigned: 1 }];
      }
      return [];
    });
  });

  const headers = () => ({ Authorization: `Bearer ${token}` });
  const env = (overrides: Partial<Env> = {}) =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      LOCAL_DATABASE_URL: 'postgresql://local/test',
      ...overrides,
    });

  it('requires a verified CRM session before listing conversations', async () => {
    const res = await request(app, '/api/v1/conversations', {}, env());
    expect(res.status).toBe(401);
  });

  it('returns a paginated inbox with a last-message preview', async () => {
    const res = await request(app, '/api/v1/conversations?page=1&pageSize=20', { headers: headers() }, env());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 20,
      items: [{ id: conversation.id, lastMessagePreview: 'Здравствуйте', channel: { type: 'WHATSAPP' } }],
    });
  });

  it('returns aggregate inbox counters', async () => {
    const res = await request(app, '/api/v1/conversations/stats', { headers: headers() }, env());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ open: 3, pending: 0, unread: 2, unassigned: 1, overdueHours: 24 });
  });

  it('returns migration guidance instead of queuing sends through legacy personal sessions', async () => {
    const send = vi.fn();
    const res = await request(app, `/api/v1/conversations/${conversation.id}/messages`, {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello' }),
    }, env({ MESSAGE_SEND_QUEUE: { send } }));

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: expect.stringContaining('GramJS'),
      },
    });
    expect(send).not.toHaveBeenCalled();
  });
});
