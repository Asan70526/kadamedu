import { Hono } from 'hono';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../src/env';
import { errorHandler } from '../src/middleware/error';
import { createAuditRoutes } from '../src/modules/audit/routes';
import { createAutomationRoutes } from '../src/modules/automation/routes';
import { makeEnv } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  auditRows: [] as unknown[],
  auditTotal: 0,
  automationRows: [] as Array<Record<string, unknown>>,
  updatedRule: null as Record<string, unknown> | null,
  sqlCalls: [] as Array<{ query: string; values: unknown[] }>,
  auditInsert: null as { query: string; values: unknown[] } | null,
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) => {
      const sql = async (parts: TemplateStringsArray, ...values: unknown[]) => {
        const query = parts.join('?');
        mocks.sqlCalls.push({ query, values });
        if (/SELECT count\(\*\)::int AS total/i.test(query)) return [{ total: mocks.auditTotal }];
        if (/FROM activities/i.test(query)) return mocks.auditRows;
        if (/UPDATE automation_rules/i.test(query)) {
          return mocks.updatedRule ? [mocks.updatedRule] : [];
        }
        if (/SELECT \* FROM automation_rules/i.test(query)) {
          if (!/WHERE key = \?/i.test(query)) return mocks.automationRows;
          const key = values[0];
          return mocks.automationRows.filter((row) => row.key === key);
        }
        if (/INSERT INTO activities/i.test(query)) {
          mocks.auditInsert = { query, values };
          return [];
        }
        return [];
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

describe('audit and automation routes', () => {
  let app: Hono<AppEnv>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'audit-automation-routes-test';
    jwk.alg = 'RS256';
    const keySet = createLocalJWKSet({ keys: [jwk] });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'audit-automation-routes-test' })
      .setSubject(SUB)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(pair.privateKey);

    app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('requestId', 'test-request');
      await next();
    });
    app.onError(errorHandler);
    app.route('/api/v1', createAuditRoutes({ keySet }));
    app.route('/api/v1', createAutomationRoutes({ keySet }));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auditRows = [];
    mocks.auditTotal = 0;
    mocks.automationRows = [];
    mocks.updatedRule = null;
    mocks.sqlCalls = [];
    mocks.auditInsert = null;
    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cadmin',
      email: 'admin@kadamedu.local',
      name: 'Admin',
      role: 'ADMIN',
      branchId: null,
      avatarUrl: null,
      permissions: [],
    });
  });

  const env = () =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      SUPABASE_JWKS_URL: 'https://example.test/jwks.json',
      LOCAL_DATABASE_URL: 'postgresql://local/test',
    });
  const headers = () => ({ Authorization: `Bearer ${token}` });

  it('requires authentication and audit:read permission', async () => {
    const unauthenticated = await app.request('/api/v1/audit', {}, env());
    expect(unauthenticated.status).toBe(401);

    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cmanager',
      email: 'manager@kadamedu.local',
      name: 'Manager',
      role: 'MANAGER',
      branchId: null,
      avatarUrl: null,
      permissions: [],
    });
    const forbidden = await app.request('/api/v1/audit', { headers: headers() }, env());
    expect(forbidden.status).toBe(403);
  });

  it('validates and applies audit filters with Nest pagination defaults', async () => {
    mocks.auditRows = [{ id: 'activity-1', entity: 'Lead', actor: { id: 'cadmin' } }];
    mocks.auditTotal = 31;
    const response = await app.request(
      '/api/v1/audit?entity=%20Lead%20&type=LEAD_CREATED&actorId=cadmin&from=2026-10-01&to=2026-11-01&page=2&pageSize=5',
      { headers: headers() },
      env(),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toEqual({
      items: mocks.auditRows,
      total: 31,
      page: 2,
      pageSize: 5,
      totalPages: 7,
    });

    const listQuery = mocks.sqlCalls.find(({ query }) => /ORDER BY a\."createdAt" DESC/.test(query));
    expect(listQuery?.query).toContain('LEFT JOIN users u ON u.id = a."actorId"');
    expect(listQuery?.values).toContain('Lead');
    expect(listQuery?.values).toContain('LEAD_CREATED');
    expect(listQuery?.values).toContain('cadmin');
    expect(listQuery?.values).toContain(5);
    expect(listQuery?.values).toContain(5);

    const invalid = await app.request(
      '/api/v1/audit?page=0&pageSize=101',
      { headers: headers() },
      env(),
    );
    expect(invalid.status).toBe(400);
  });

  it('serves both automation list contracts and always reports enabled', async () => {
    mocks.automationRows = [
      { id: 'rule-1', key: 'welcome', name: 'Welcome', isEnabled: false, config: { delay: 5 } },
    ];
    for (const path of ['/api/v1/automation', '/api/v1/automation/rules']) {
      const response = await app.request(path, { headers: headers() }, env());
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([{ ...mocks.automationRows[0], isEnabled: true }]);
    }

    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'cmanager',
      email: 'manager@kadamedu.local',
      name: 'Manager',
      role: 'MANAGER',
      branchId: null,
      avatarUrl: null,
      permissions: [],
    });
    const denied = await app.request(
      '/api/v1/automation/rules/welcome',
      {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ isEnabled: false }),
      },
      env(),
    );
    expect(denied.status).toBe(403);
  });

  it('validates updates, forces automation on, and records a best-effort audit event', async () => {
    mocks.automationRows = [{ id: 'rule-1', key: 'welcome', name: 'Welcome' }];
    mocks.updatedRule = {
      id: 'rule-1',
      key: 'welcome',
      name: 'Welcome',
      isEnabled: true,
      config: { delay: 10 },
    };
    const response = await app.request(
      '/api/v1/automation/rules/welcome',
      {
        method: 'PATCH',
        headers: {
          ...headers(),
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.5',
          'user-agent': 'vitest',
        },
        body: JSON.stringify({ isEnabled: false, config: { delay: 10 } }),
      },
      env(),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toEqual(mocks.updatedRule);
    const update = mocks.sqlCalls.find(({ query }) => /UPDATE automation_rules/.test(query));
    expect(update?.query).toContain('"isEnabled" = TRUE');
    expect(update?.values).toContain('{"delay":10}');
    expect(mocks.auditInsert?.query).toContain('AUTOMATION_RULE_UPDATED');
    expect(mocks.auditInsert?.values).toContain('203.0.113.5');
    expect(mocks.auditInsert?.values).toContain('vitest');

    const invalid = await app.request(
      '/api/v1/automation/rules/welcome',
      {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ isEnabled: 'false' }),
      },
      env(),
    );
    expect(invalid.status).toBe(400);
  });

  it('returns not found for unknown automation keys', async () => {
    const response = await app.request(
      '/api/v1/automation/rules/missing',
      {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ isEnabled: true }),
      },
      env(),
    );
    expect(response.status).toBe(404);
  });
});
