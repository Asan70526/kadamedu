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
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) => run({}),
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const AUDIENCE = 'authenticated';
const SUB = '11111111-1111-4111-8111-111111111111';

describe('GET /api/v1/auth/me', () => {
  let privateKey: CryptoKey;
  let keySet: ReturnType<typeof createLocalJWKSet>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'test-kid';
    jwk.alg = 'RS256';
    keySet = createLocalJWKSet({ keys: [jwk] });
    app = createApp({ authKeySet: keySet });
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
      permissions: ['dashboard:view', 'leads:read'],
    });
  });

  async function signToken(
    claims: Record<string, unknown>,
    options?: { expired?: boolean; issuer?: string; audience?: string },
  ) {
    const now = Math.floor(Date.now() / 1000);
    let builder = new SignJWT({
      role: 'authenticated',
      email: 'manager@kadamedu.local',
      is_anonymous: false,
      session_id: 'session-1',
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
      .setSubject(String(claims.sub ?? SUB))
      .setIssuer(options?.issuer ?? ISSUER)
      .setAudience(options?.audience ?? AUDIENCE)
      .setIssuedAt(now - 10);

    if (options?.expired) {
      builder = builder.setExpirationTime(now - 60);
    } else {
      builder = builder.setExpirationTime(now + 3600);
    }
    return builder.sign(privateKey);
  }

  function env() {
    return makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_JWKS_URL: 'https://example.test/jwks.json',
      SUPABASE_ISS: ISSUER,
      SUPABASE_JWT_AUD: AUDIENCE,
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    });
  }

  it('returns 401 without Authorization', async () => {
    const res = await request(app, '/api/v1/auth/me', {}, env());
    expect(res.status).toBe(401);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('rejects Nest-like HS256 JWT', async () => {
    // Symmetric token cannot verify against RS256 JWKS
    const nestish =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
      Buffer.from(
        JSON.stringify({
          sub: 'cmusercuid000000000000001',
          role: 'ADMIN',
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      ).toString('base64url') +
      '.invalidsig';

    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${nestish}` } },
      env(),
    );
    expect(res.status).toBe(401);
    expect(mocks.resolveCrmUserByAuthSub).not.toHaveBeenCalled();
  });

  it('rejects invalid signature', async () => {
    const other = await generateKeyPair('RS256');
    const token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-kid' })
      .setSubject(SUB)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('1h')
      .sign(other.privateKey);

    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('rejects expired JWT', async () => {
    const token = await signToken({}, { expired: true });
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('rejects wrong issuer', async () => {
    const token = await signToken({}, { issuer: 'https://evil.example/auth/v1' });
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('rejects wrong audience', async () => {
    const token = await signToken({}, { audience: 'anon' });
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('rejects anonymous JWT', async () => {
    const token = await signToken({ is_anonymous: true, role: 'authenticated' });
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('rejects GoTrue role=anon', async () => {
    const token = await signToken({ role: 'anon', is_anonymous: false });
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('returns 401 when CRM user is not linked', async () => {
    const { unauthorized } = await import('../src/lib/errors');
    mocks.resolveCrmUserByAuthSub.mockRejectedValue(unauthorized('Пользователь не привязан к CRM'));
    const token = await signToken({});
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('returns 401 when CRM user is inactive', async () => {
    const { unauthorized } = await import('../src/lib/errors');
    mocks.resolveCrmUserByAuthSub.mockRejectedValue(unauthorized('Пользователь заблокирован'));
    const token = await signToken({});
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(401);
  });

  it('returns user profile for valid linked JWT', async () => {
    const token = await signToken({});
    const res = await request(
      app,
      '/api/v1/auth/me',
      { headers: { Authorization: `Bearer ${token}` } },
      env(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: 'cmusercuid000000000000001',
      email: 'manager@kadamedu.local',
      name: 'Manager',
      role: 'MANAGER',
      branchId: null,
      avatarUrl: null,
    });
    expect(Array.isArray(body.permissions)).toBe(true);
    expect(body).not.toHaveProperty('passwordHash');
    expect(body).not.toHaveProperty('supabase_auth_id');
    expect(body).not.toHaveProperty('supabaseAuthId');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.resolveCrmUserByAuthSub).toHaveBeenCalledWith(expect.anything(), SUB);
  });
});
