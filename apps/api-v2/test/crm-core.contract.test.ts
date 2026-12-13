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

describe('CRM core route contracts', () => {
  let app: ReturnType<typeof createApp>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'crm-core-test';
    jwk.alg = 'RS256';
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'crm-core-test' })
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
      if (query.includes('SELECT status::text AS status, count(*)::int AS count FROM leads')) {
        return [{ status: 'NEW', count: 2 }];
      }
      if (query.includes('SELECT count(*)::int AS total FROM clients')) return [{ total: 4 }];
      return [];
    });
  });

  const headers = () => ({ Authorization: `Bearer ${token}` });
  const env = () =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    });

  it('mounts protected lead routes and requires authentication', async () => {
    const res = await request(app, '/api/v1/leads/board-summary', {}, env());
    expect(res.status).toBe(401);
  });

  it('returns all lead stages and counts from the board summary', async () => {
    const res = await request(
      app,
      '/api/v1/leads/board-summary',
      { headers: headers() },
      env(),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      total: 2,
      columns: expect.arrayContaining([{ status: 'NEW', count: 2, items: [] }]),
    });
  });

  it('returns a paginated clients payload', async () => {
    const res = await request(app, '/api/v1/clients?page=2&pageSize=10', { headers: headers() }, env());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      items: [],
      total: 4,
      page: 2,
      pageSize: 10,
      pageCount: 1,
    });
  });

  it('returns an appointments calendar payload with a bounded range', async () => {
    const res = await request(app, '/api/v1/appointments', { headers: headers() }, env());
    const body = (await res.json()) as { from: string; to: string; items: unknown[] };

    expect(res.status).toBe(200);
    expect(Date.parse(body.to) - Date.parse(body.from)).toBe(30 * 86_400_000);
    expect(body.items).toEqual([]);
  });

  it('exposes content reads only behind authenticated CRM permissions', async () => {
    const res = await request(app, '/api/v1/content/courses', { headers: headers() }, env());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });
});
