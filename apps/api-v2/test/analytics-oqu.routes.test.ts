import { Hono } from 'hono';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../src/env';
import { errorHandler } from '../src/middleware/error';
import { createAnalyticsRoutes } from '../src/modules/analytics/routes';
import { createOquRoutes, parseCsv } from '../src/modules/oqu/routes';
import { makeEnv } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  queryRows: vi.fn(),
  begin: vi.fn(),
}));

vi.mock('../src/db/client', () => {
  const sql = Object.assign(
    async (strings: TemplateStringsArray, ...values: unknown[]) =>
      mocks.queryRows(strings.join(' '), values),
    {
      array: (values: unknown[]) => values,
      begin: async (run: (transaction: unknown) => Promise<unknown>) => {
        mocks.begin();
        return run(sql);
      },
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
const ORG = {
  id: 'oqu_stepnoy4',
  code: 'stepnoy-4',
  name: 'ИП КАДАМ — Степной-4',
  address: 'Караганда, мкр. Степной-4, 20',
  isActive: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

describe('analytics and OQU route contracts', () => {
  let app: Hono<AppEnv>;
  let token = '';

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'analytics-oqu-test';
    jwk.alg = 'RS256';
    const keySet = createLocalJWKSet({ keys: [jwk] });
    app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route('/', createAnalyticsRoutes({ keySet }));
    app.route('/', createOquRoutes({ keySet }));
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'analytics-oqu-test' })
      .setSubject(SUBJECT)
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
    mocks.queryRows.mockImplementation(async (query: string) => {
      if (query.includes('SELECT * FROM oqu_organizations WHERE code')) return [ORG];
      if (query.includes('SELECT * FROM oqu_organizations')) return [ORG];
      if (query.includes('INSERT INTO oqu_sync_runs') && query.includes('RETURNING *')) {
        return [{ id: 'csync', status: 'SUCCESS', rowsTotal: 1, rowsImported: 1 }];
      }
      if (query.includes('SELECT sum(amount) AS revenue')) return [{ revenue: null, count: 0 }];
      if (query.includes('SELECT sum("presentCount")')) return [{ present: null, absent: null }];
      if (query.includes('SELECT count(*)::int AS count')) return [{ count: 0 }];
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

  it('protects analytics routes and validates the overview day range', async () => {
    const unauthenticated = await app.request('/analytics/overview', {}, env());
    expect(unauthenticated.status).toBe(401);

    const invalid = await app.request(
      '/analytics/overview?days=366',
      { headers: headers() },
      env(),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: 'VALIDATION' } });
  });

  it('validates OQU query organization codes', async () => {
    const response = await app.request(
      '/oqu/analytics?organizationCode=unknown',
      { headers: headers() },
      env(),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION' } });
  });

  it('rejects OQU imports above the 5MB request bound', async () => {
    const body = JSON.stringify({
      organizationCode: 'stepnoy-4',
      entity: 'students',
      csvText: `name\n${'x'.repeat(5_000_000)}`,
    });
    const response = await app.request(
      '/oqu/import',
      {
        method: 'POST',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body,
      },
      env(),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION' } });
    expect(mocks.begin).not.toHaveBeenCalled();
  });

  it('imports CSV rows in one transaction and returns the sync run', async () => {
    const response = await app.request(
      '/oqu/import',
      {
        method: 'POST',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organizationCode: 'stepnoy-4',
          entity: 'students',
          csvText: 'id;fullname;age\nstudent-1;Алия;8',
        }),
      },
      env(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'csync', status: 'SUCCESS' });
    expect(mocks.begin).toHaveBeenCalledOnce();
    expect(mocks.queryRows.mock.calls.some(([query]) => String(query).includes('INSERT INTO oqu_students'))).toBe(true);
  });

  it('denies imports to non-admin users, even if assigned integration permission', async () => {
    mocks.resolveCrmUserByAuthSub.mockResolvedValue({
      id: 'manager',
      email: 'manager@kadamedu.local',
      name: 'Manager',
      role: 'MANAGER',
      branchId: null,
      avatarUrl: null,
      permissions: ['integrations:manage'],
    });
    const response = await app.request(
      '/oqu/import',
      {
        method: 'POST',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organizationCode: 'stepnoy-4',
          entity: 'students',
          csvText: 'id;fullname\nstudent-1;Алия',
        }),
      },
      env(),
    );
    expect(response.status).toBe(403);
    expect(mocks.begin).not.toHaveBeenCalled();
  });

  it('exports CSV with the expected download response headers', async () => {
    const response = await app.request('/oqu/export.csv', { headers: headers() }, env());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="oqu-analytics.csv"',
    );
    expect(await response.text()).toContain(
      'code;name;studentsTotal;studentsActive;groups;revenue;paymentsCount;attendanceRate',
    );
  });

  it('parses semicolon CSV and escaped quotes', () => {
    expect(parseCsv('name;group\n"Aliya ""A""";Robotics')).toEqual([
      { name: 'Aliya "A"', group: 'Robotics' },
    ]);
  });
});
