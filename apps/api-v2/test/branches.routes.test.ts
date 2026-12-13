import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  queryRows: [] as unknown[],
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) => {
      const fakeSql = async () => mocks.queryRows;
      return run(fakeSql);
    },
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const SUB = '11111111-1111-4111-8111-111111111111';

describe('authenticated branches API', () => {
  let app: ReturnType<typeof createApp>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'branch-routes-test';
    jwk.alg = 'RS256';
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'branch-routes-test' })
      .setSubject(SUB)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(pair.privateKey);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryRows = [
      {
        id: 'cbranch1',
        name: 'Алматы',
        slug: 'almaty',
        isActive: true,
        sortOrder: 0,
        _count: { clients: 3, leads: 4, students: 2, users: 1 },
      },
    ];
    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cmusercuid000000000000001',
      email: 'manager@kadamedu.local',
      name: 'Manager',
      role: 'MANAGER',
      branchId: null,
      avatarUrl: null,
      permissions: ['branches:read'],
    });
  });

  const authHeaders = () => ({ Authorization: `Bearer ${token}` });
  const env = () =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      SUPABASE_JWKS_URL: 'https://example.test/jwks.json',
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    });

  it('requires a verified Supabase session before branch reads', async () => {
    const res = await request(app, '/api/v1/branches', {}, env());
    expect(res.status).toBe(401);
    expect(mocks.resolveCrmUserByAuthSub).not.toHaveBeenCalled();
  });

  it('lists branches for a user with read permission', async () => {
    const res = await request(app, '/api/v1/branches', { headers: authHeaders() }, env());
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual(mocks.queryRows);
  });

  it('denies branch writes to roles without branches:write', async () => {
    const res = await request(
      app,
      '/api/v1/branches',
      {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Новый филиал' }),
      },
      env(),
    );
    expect(res.status).toBe(403);
  });
});
