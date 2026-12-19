import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { RealtimeDurableObject } from '../src/modules/realtime/durable-object';
import { makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({
  resolveCrmUserByAuthSub: vi.fn(),
  sql: vi.fn(async () => []),
  dispatch: vi.fn(async (_request: Request) => new Response('upgraded')),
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

type FakeSocket = {
  rooms: string[];
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

function fakeSocket(userId: string, rooms: string[]): FakeSocket {
  let attachment = { userId, role: 'ADMIN', rooms };
  return {
    get rooms() {
      return attachment.rooms;
    },
    serializeAttachment(value) {
      attachment = value as typeof attachment;
    },
    deserializeAttachment() {
      return attachment;
    },
    send: vi.fn(),
    close: vi.fn(),
  };
}

describe('realtime routes and Durable Object', () => {
  let app: ReturnType<typeof createApp>;
  let token = '';
  const namespace = {
    idFromName: vi.fn((name: string) => name),
    get: vi.fn(() => ({ fetch: mocks.dispatch })),
  } as unknown as DurableObjectNamespace;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = 'realtime-routes-test';
    jwk.alg = 'RS256';
    app = createApp({ authKeySet: createLocalJWKSet({ keys: [jwk] }) });
    token = await new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'realtime-routes-test' })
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
      permissions: ['conversations:read'],
    });
  });

  const env = () =>
    makeEnv({
      SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
      SUPABASE_ISS: ISSUER,
      LOCAL_DATABASE_URL: 'postgresql://local/test',
      REALTIME: namespace,
    });

  it('verifies a Supabase JWT from the browser query token before proxying the upgrade', async () => {
    const response = await request(
      app,
      `/api/v1/realtime?token=${encodeURIComponent(token)}`,
      {
        headers: {
          upgrade: 'websocket',
          origin: 'http://localhost:3000',
        },
      },
      env(),
    );
    expect(response.status).toBe(200);
    expect(namespace.idFromName).toHaveBeenCalledWith('kadamedu-realtime-v1');
    const forwarded = mocks.dispatch.mock.calls[0]?.[0] as Request;
    expect(forwarded.headers.get('x-realtime-user-id')).toBe('cmusercuid000000000000001');
    expect(forwarded.headers.get('x-realtime-user-role')).toBe('ADMIN');
  });

  it('rejects unauthenticated or foreign-origin upgrades', async () => {
    const noToken = await request(app, '/api/v1/realtime', {
      headers: { upgrade: 'websocket', origin: 'http://localhost:3000' },
    }, env());
    expect(noToken.status).toBe(401);

    const foreignOrigin = await request(
      app,
      `/api/v1/realtime?token=${encodeURIComponent(token)}`,
      { headers: { upgrade: 'websocket', origin: 'https://attacker.example' } },
      env(),
    );
    expect(foreignOrigin.status).toBe(403);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('subscribes to authorized conversation rooms and fans conversation events into inbox', async () => {
    const conversationSocket = fakeSocket('user-1', ['user:user-1', 'inbox']);
    const inboxSocket = fakeSocket('user-2', ['user:user-2', 'inbox']);
    const state = {
      acceptWebSocket: vi.fn(),
      getWebSockets: () => [conversationSocket, inboxSocket],
    } as unknown as DurableObjectState;
    const durableObject = new RealtimeDurableObject(state, makeEnv());

    await durableObject.webSocketMessage(
      conversationSocket as unknown as WebSocket,
      JSON.stringify({ event: 'conversation:subscribe', data: { conversationId: 'cconversation1' } }),
    );
    expect(conversationSocket.rooms).toContain('conversation:cconversation1');
    expect(conversationSocket.send).toHaveBeenCalledWith(
      JSON.stringify({ event: 'conversation:subscribe', data: { ok: true } }),
    );

    await durableObject.fetch(new Request('https://realtime.internal/publish', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        room: { type: 'conversation', id: 'cconversation1' },
        event: 'message.new',
        payload: { id: 'message-1', conversationId: 'cconversation1' },
      }),
    }));
    expect(conversationSocket.send).toHaveBeenCalledWith(expect.stringContaining('"event":"message.new"'));
    expect(inboxSocket.send).toHaveBeenCalledWith(expect.stringContaining('"event":"message.new"'));
  });
});
