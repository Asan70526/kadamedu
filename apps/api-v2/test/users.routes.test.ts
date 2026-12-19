import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) => {
      const fakeSql = async () => [{ total: 0 }];
      return run(fakeSql);
    },
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const SUB = '11111111-1111-4111-8111-111111111111';

describe('user administration routes', () => {
  let app: ReturnType<typeof createApp>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'users-routes-test';
    jwk.alg = 'RS256';
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'users-routes-test' })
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
      email: 'manager@kadamedu.local',
      name: 'Manager',
      role: 'MANAGER',
      branchId: null,
      avatarUrl: null,
      permissions: ['dashboard:view'],
    });
  });

  const env = () =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      SUPABASE_JWKS_URL: 'https://example.test/jwks.json',
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    });

  it('does not expose staff records to a manager without managers:read', async () => {
    const res = await request(
      app,
      '/api/v1/users',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(403);
  });

  it('does not allow regular managers to provision CRM accounts', async () => {
    const res = await request(
      app,
      '/api/v1/users',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'new@kadamedu.local',
          name: 'New Manager',
          password: 'SecurePassword123',
          role: 'MANAGER',
        }),
      },
      env(),
    );
    expect(res.status).toBe(403);
  });

  it('fails closed when the privileged provisioning key is absent', async () => {
    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cadmin',
      email: 'admin@kadamedu.local',
      name: 'Admin',
      role: 'ADMIN',
      branchId: null,
      avatarUrl: null,
      permissions: ['managers:write'],
    });
    const res = await request(
      app,
      '/api/v1/users',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'new@kadamedu.local',
          name: 'New Manager',
          password: 'SecurePassword123',
          role: 'MANAGER',
        }),
      },
      env(),
    );
    expect(res.status).toBe(503);
  });
});
