import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  sql: vi.fn(async () => []),
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run(mocks.sql),
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const SUB = '11111111-1111-4111-8111-111111111111';

describe('uploads routes', () => {
  let app: ReturnType<typeof createApp>;
  let token = '';
  const objects = new Map<string, { bytes: Uint8Array; customMetadata: Record<string, string> }>();
  const bucket = {
    put: vi.fn(async (key: string, value: Uint8Array, options: { customMetadata: Record<string, string> }) => {
      objects.set(key, { bytes: value, customMetadata: options.customMetadata });
      return null;
    }),
    get: vi.fn(async (key: string) => {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        body: new Response(entry.bytes).body,
        size: entry.bytes.byteLength,
        httpEtag: '"test-etag"',
        customMetadata: entry.customMetadata,
      };
    }),
  } as unknown as R2Bucket;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'uploads-routes-test';
    jwk.alg = 'RS256';
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'uploads-routes-test' })
      .setSubject(SUB)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(pair.privateKey);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    objects.clear();
    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cmusercuid000000000000001',
      email: 'admin@kadamedu.local',
      name: 'Admin',
      role: 'ADMIN',
      branchId: null,
      avatarUrl: null,
      permissions: ['uploads:write', 'conversations:read'],
    });
  });

  const env = () =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      LOCAL_DATABASE_URL: 'postgresql://local/test',
      UPLOADS_BUCKET: bucket,
    });
  const headers = () => ({ Authorization: `Bearer ${token}` });
  const pngForm = (name = 'photo.png', mimeType = 'image/png') => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: mimeType }), name);
    return form;
  };

  it('requires an authenticated upload permission', async () => {
    const response = await request(app, '/api/v1/uploads', {
      method: 'POST',
      body: pngForm(),
    }, env());
    expect(response.status).toBe(401);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it('stores an accepted upload under a generated key and serves it safely', async () => {
    const response = await request(app, '/api/v1/uploads', {
      method: 'POST',
      headers: headers(),
      body: pngForm(),
    }, env());
    expect(response.status).toBe(201);
    const result = await response.json() as {
      id: string;
      url: string;
      path: string;
      name: string;
      mimeType: string;
      size: number;
    };
    expect(result).toMatchObject({
      path: expect.stringMatching(/^\/uploads\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/),
      name: 'photo.png',
      mimeType: 'image/png',
      size: 8,
    });
    expect(result.url).toContain(result.path);

    const delivered = await request(app, result.path, {}, env());
    expect(delivered.status, await delivered.clone().text()).toBe(200);
    expect(delivered.headers.get('content-type')).toBe('image/png');
    expect(delivered.headers.get('x-content-type-options')).toBe('nosniff');
    expect(delivered.headers.get('content-disposition')).toContain('inline');
    expect(new Uint8Array(await delivered.arrayBuffer())).toHaveLength(8);
  });

  it('rejects mismatched MIME and extension before writing to R2', async () => {
    const response = await request(app, '/api/v1/uploads', {
      method: 'POST',
      headers: headers(),
      body: pngForm('spoof.pdf', 'application/pdf'),
    }, env());
    expect(response.status).toBe(400);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it('enforces the configured upload size cap', async () => {
    const bytes = new Uint8Array(1024 * 1024 + 1);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'image/png' }), 'large.png');
    const response = await request(app, '/api/v1/uploads', {
      method: 'POST',
      headers: headers(),
      body: form,
    }, makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      LOCAL_DATABASE_URL: 'postgresql://local/test',
      MAX_UPLOAD_MB: '1',
      UPLOADS_BUCKET: bucket,
    }));
    expect(response.status).toBe(400);
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it('fails closed when no R2 binding exists', async () => {
    const response = await request(app, '/api/v1/uploads', {
      method: 'POST',
      headers: headers(),
      body: pngForm(),
    }, makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    }));
    expect(response.status).toBe(503);
  });
});
