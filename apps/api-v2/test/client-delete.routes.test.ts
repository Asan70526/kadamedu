import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { makeEnv, request } from './helpers';

const mock = vi.hoisted(() => ({
  resolve: vi.fn(),
  statements: [] as Array<{ sql: string; params: unknown[] }>,
  found: true,
  linked: false,
}));
vi.mock('../src/auth/resolve-user', () => ({
  resolveCrmUserByAuthSub: mock.resolve,
}));
vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run({
        begin: (fn: (tx: unknown) => Promise<unknown>) => fn(async (parts: TemplateStringsArray, ...params: unknown[]) => {
          const sql = parts.join('?').trim();
          mock.statements.push({ sql, params });
          if (sql.startsWith('SELECT id FROM clients')) return mock.found ? [{ id: 'selected-client' }] : [];
          if (sql.startsWith('SELECT (')) return [{ hasLinks: mock.linked }];
          return [];
        }),
      }),
  };
});

const ISSUER = 'https://example.test/auth/v1';
const SUB = '11111111-1111-4111-8111-111111111111';

describe('permanent CRM client deletion', () => {
  let app: ReturnType<typeof createApp>;
  let token: string;
  const env = makeEnv({
    SUPABASE_URL: 'https://example.test',
    SUPABASE_ISS: ISSUER,
    SUPABASE_JWKS_URL: 'https://example.test/jwks.json',
    LOCAL_DATABASE_URL: 'postgresql://local/test',
  });
  const call = (authenticated = true) =>
    request(app, '/api/v1/clients/selected-client', {
      method: 'DELETE',
      headers: authenticated ? { Authorization: `Bearer ${token}` } : {},
    }, env);

  beforeAll(async () => {
    const key = await generateKeyPair('RS256', { extractable: true });
    const jwk = { ...await exportJWK(key.publicKey), kid: 'client-delete', alg: 'RS256' };
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'client-delete' })
      .setSubject(SUB).setIssuer(ISSUER).setAudience('authenticated').setExpirationTime('1h')
      .sign(key.privateKey);
  });

  function role(role: 'ADMIN' | 'MANAGER') {
    mock.resolve.mockResolvedValue({
      id: 'test-actor', email: 'local@example.test', name: 'Test', role,
      branchId: null, avatarUrl: null, permissions: ['clients:read', 'clients:write'],
    });
  }

  beforeEach(() => {
    mock.statements.length = 0;
    mock.found = true;
    mock.linked = false;
    role('ADMIN');
  });

  it('rejects unauthenticated requests', async () => {
    expect((await call(false)).status).toBe(401);
    expect(mock.statements).toHaveLength(0);
  });

  it('rejects a manager even with client write permission', async () => {
    role('MANAGER');
    expect((await call()).status).toBe(403);
    expect(mock.statements).toHaveLength(0);
  });

  it('returns not found without deleting anything', async () => {
    mock.found = false;
    expect((await call()).status).toBe(404);
    expect(mock.statements).toHaveLength(1);
  });

  it('blocks cards with related records', async () => {
    mock.linked = true;
    expect((await call()).status).toBe(409);
    expect(mock.statements.filter(({ sql }) => sql.startsWith('DELETE'))).toEqual([]);
    for (const table of ['children', 'leads', 'students', 'conversations', 'appointments', 'broadcast_group_members', 'broadcast_recipients']) {
      expect(mock.statements[1]?.sql).toContain(`FROM ${table} WHERE`);
    }
  });

  it('deletes only the selected client and audits the operation', async () => {
    expect((await call()).status).toBe(200);
    expect(mock.statements.filter(({ sql }) => sql.startsWith('DELETE'))).toEqual([
      { sql: 'DELETE FROM clients WHERE id = ?', params: ['selected-client'] },
    ]);
    expect(mock.statements[3]?.sql).toContain('CLIENT_DELETED');
    expect(mock.statements[3]?.params).toContain('test-actor');
  });
});
