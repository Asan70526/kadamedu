import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run(async () => []),
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const SUB = '11111111-1111-4111-8111-111111111111';

describe('Supabase Auth routes', () => {
  let privateKey: CryptoKey;
  let app: ReturnType<typeof createApp>;
  let accessToken: string;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'auth-routes-test';
    jwk.alg = 'RS256';
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    accessToken = await new SignJWT({
      role: 'authenticated',
      email: 'manager@kadamedu.local',
      is_anonymous: false,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'auth-routes-test' })
      .setSubject(SUB)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(privateKey);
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
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/logout')) return new Response(null, { status: 204 });
      return Response.json({
        access_token: accessToken,
        refresh_token: 'rotated-refresh-token',
        expires_in: 3600,
        token_type: 'bearer',
      });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  function env() {
    return makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_JWKS_URL: 'https://example.test/jwks.json',
      SUPABASE_ISS: ISSUER,
      SUPABASE_JWT_AUD: 'authenticated',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    });
  }

  it('signs in through Supabase Auth and only returns a linked CRM user', async () => {
    const res = await request(
      app,
      '/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ' MANAGER@KADAMEDU.LOCAL ', password: 'secret' }),
      },
      env(),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      accessToken,
      refreshToken: 'rotated-refresh-token',
      expiresIn: 3600,
      user: { id: 'cmusercuid000000000000001', role: 'MANAGER' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1/token?grant_type=password',
    );
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get('apikey')).toBe('sb_publishable_test');
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'manager@kadamedu.local',
      password: 'secret',
    });
    expect(mocks.resolveCrmUserByAuthSub).toHaveBeenCalledWith(expect.anything(), SUB);
  });

  it('rotates refresh tokens through Supabase Auth', async () => {
    const res = await request(
      app,
      '/api/v1/auth/refresh',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'old-refresh-token' }),
      },
      env(),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ refreshToken: 'rotated-refresh-token' });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('grant_type=refresh_token');
    expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
      refresh_token: 'old-refresh-token',
    });
  });

  it('sets a new Supabase password only for an authenticated linked CRM user', async () => {
    const res = await request(
      app,
      '/api/v1/auth/password',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password: 'new-secure-password' }),
      },
      env(),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1/user',
    );
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${accessToken}`);
    expect(JSON.parse(String(init.body))).toEqual({ password: 'new-secure-password' });
  });

  it('revokes a newly-issued session when no explicit CRM link exists', async () => {
    const { unauthorized } = await import('../src/lib/errors');
    mocks.resolveCrmUserByAuthSub.mockRejectedValue(unauthorized('Пользователь не привязан к CRM'));

    const res = await request(
      app,
      '/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'manager@kadamedu.local', password: 'secret' }),
      },
      env(),
    );

    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('/auth/v1/logout?scope=local');
  });

  it('rejects malformed login and invalid credentials without exposing account existence', async () => {
    const invalidCredentialsFetch = vi.fn(async () =>
      Response.json({ msg: 'Invalid login credentials' }, { status: 400 }),
    );
    vi.stubGlobal('fetch', invalidCredentialsFetch);

    const res = await request(
      app,
      '/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'manager@kadamedu.local', password: 'wrong' }),
      },
      env(),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: { message: 'Неверный email или пароль' },
    });

    const malformed = await request(
      app,
      '/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'invalid', password: '' }),
      },
      env(),
    );
    expect(malformed.status).toBe(400);
    expect(invalidCredentialsFetch).toHaveBeenCalledTimes(1);
  });

  it('requires the publishable key and never accepts a missing refresh token', async () => {
    const noKey = await request(
      app,
      '/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'manager@kadamedu.local', password: 'secret' }),
      },
      makeEnv({ SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co' }),
    );
    expect(noKey.status).toBe(503);

    const noRefresh = await request(
      app,
      '/api/v1/auth/refresh',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      env(),
    );
    expect(noRefresh.status).toBe(400);
  });

  it('revokes the current Supabase session on logout', async () => {
    const res = await request(
      app,
      '/api/v1/auth/logout',
      { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } },
      env(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/auth/v1/logout?scope=local');
    expect(new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit).headers).get('authorization'))
      .toBe(`Bearer ${accessToken}`);
  });
});
