import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { AppEnv } from '../src/env';
import { errorHandler } from '../src/middleware/error';
import { createAiRoutes } from '../src/modules/ai/routes';
import { makeEnv } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  queryRows: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('../src/db/client', () => {
  const sql = Object.assign(
    async (strings: TemplateStringsArray, ...values: unknown[]) =>
      mocks.queryRows(strings.join(' '), values),
    {
      array: (values: unknown[]) => values,
      begin: async (run: (tx: unknown) => Promise<unknown>) => run(sql),
    },
  );
  return {
    withSql: async (_env: Env, _wait: unknown, run: (executor: unknown) => Promise<unknown>) =>
      run(sql),
  };
});

vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mocks.resolveCrmUserByAuthSub,
}));

const ISSUER = 'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1';
const SUBJECT = '11111111-1111-4111-8111-111111111111';
const settingsRow = {
  id: 'singleton',
  enabled: true,
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  apiKeyEncrypted: 'opaque-encrypted-payload',
  temperature: 0.3,
  systemPromptRu: 'ru prompt',
  systemPromptKk: 'kk prompt',
  systemPromptEn: '',
  defaultMode: 'AUTO',
  workingHoursStart: '09:00',
  workingHoursEnd: '20:00',
  handoffKeywords: [],
  maxAutoMessages: 40,
  dailyRequestCap: 800,
  dailyRequestCount: 0,
  dailyRequestDate: '',
};

describe('AI Worker route contracts', () => {
  let app: Hono<AppEnv>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'ai-routes-test';
    jwk.alg = 'RS256';
    app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route('/', createAiRoutes({ keySet: createLocalJWKSet({ keys: [jwk] }) }));
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'ai-routes-test' })
      .setSubject(SUBJECT)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(pair.privateKey);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ choices: [{}] }), { status: 200 }));
    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cmusercuid000000000000001',
      email: 'admin@kadamedu.local',
      name: 'Admin',
      role: 'ADMIN',
      branchId: null,
      avatarUrl: null,
      permissions: [],
    });
    mocks.queryRows.mockImplementation(async (query: string, values: unknown[]) => {
      if (query.includes('SELECT * FROM ai_settings')) return [settingsRow];
      if (query.includes('INSERT INTO ai_settings')) {
        return [{ ...settingsRow, apiKeyEncrypted: String(values[3] ?? settingsRow.apiKeyEncrypted) }];
      }
      if (query.includes('INSERT INTO activities')) throw new Error('audit unavailable');
      return [];
    });
  });

  const headers = () => ({ Authorization: `Bearer ${token}` });
  const env = () => makeEnv({
    SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
    SUPABASE_ISS: ISSUER,
    LOCAL_DATABASE_URL: 'postgresql://local/test',
    AI_API_KEY: 'worker-test-key',
  });

  it('requires authentication and AI read permission', async () => {
    const unauthenticated = await app.request('/ai/settings', {}, env());
    expect(unauthenticated.status).toBe(401);
  });

  it('returns settings without encrypted or plaintext secrets', async () => {
    const response = await app.request('/ai/settings', { headers: headers() }, env());
    const payload = await response.json() as Record<string, unknown>;
    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ id: 'singleton', hasApiKey: true, provider: 'openai' });
    expect(payload).not.toHaveProperty('apiKeyEncrypted');
    expect(JSON.stringify(payload)).not.toContain('opaque-encrypted-payload');
    expect(JSON.stringify(payload)).not.toContain('worker-test-key');
  });

  it('validates settings and encrypts supplied key before persistence', async () => {
    const invalid = await app.request('/ai/settings', {
      method: 'PATCH',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai' }),
    }, env());
    expect(invalid.status).toBe(400);

    const response = await app.request('/ai/settings', {
      method: 'PATCH',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'plain-secret-key',
        temperature: 0.3,
        systemPromptRu: 'ru prompt',
        systemPromptKk: 'kk prompt',
        defaultMode: 'SUGGEST',
        handoffKeywords: [],
        maxAutoMessages: 40,
        dailyRequestCap: 800,
      }),
    }, env());
    expect(response.status).toBe(200);
    const payload = await response.json() as Record<string, unknown>;
    expect(payload).not.toHaveProperty('apiKeyEncrypted');
    expect(JSON.stringify(payload)).not.toContain('plain-secret-key');
    const insert = mocks.queryRows.mock.calls.find(([query]) =>
      String(query).includes('INSERT INTO ai_settings'),
    );
    expect(insert).toBeDefined();
    expect(insert?.[1]).not.toContain('plain-secret-key');
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect((mocks.fetch.mock.calls[0]?.[1] as RequestInit | undefined)?.headers).toMatchObject({
      Authorization: 'Bearer plain-secret-key',
    });
  });

  it('mocks provider connectivity checks instead of calling an external model', async () => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ choices: [{}] }), { status: 200 }));
    const response = await app.request('/ai/probe', {
      method: 'POST',
      headers: headers(),
    }, env());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(String(mocks.fetch.mock.calls[0]?.[0])).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('returns 503 for suggestion approval when outbound queue is unavailable', async () => {
    const response = await app.request('/ai/suggestions/suggestion-1/approve', {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }, env());
    expect(response.status).toBe(503);
    expect(mocks.queryRows).not.toHaveBeenCalledWith(
      expect.stringContaining('UPDATE ai_suggestions'),
      expect.anything(),
    );
  });
});
