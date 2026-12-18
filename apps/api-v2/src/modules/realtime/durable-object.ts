import type { AppEnv } from '../../env';
import type { Role } from '@kadamedu/shared';

type RealtimeRoom =
  | { type: 'user'; id: string }
  | { type: 'inbox' }
  | { type: 'conversation'; id: string }
  /** The WhatsApp bridge on the office computer (wa-bridge). */
  | { type: 'bridge' }
  /** The Instagram bridge on the office computer (ig-bridge). */
  | { type: 'igbridge' };

/** Last state the WhatsApp bridge reported, kept in Durable Object storage. */
export type BridgeState = {
  state: 'QR' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'LOGGED_OUT';
  qrDataUrl?: string | null;
  phone?: string | null;
  name?: string | null;
  updatedAt: string;
};

export type BridgeStatus = BridgeState & { online: boolean };

type BridgeCommand = { action: 'start' | 'relogin' | 'logout'; at: string };

/** Last state the Instagram bridge reported. */
export type IgBridgeState = {
  state:
    | 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'NEED_CODE' | 'NEED_APPROVAL'
    | 'BLOCKED' | 'SESSION_EXPIRED' | 'LOGGED_OUT' | 'LOGIN_FAILED';
  username?: string | null;
  userId?: string | null;
  codeMethod?: string | null;
  codeHint?: string | null;
  /** «Нажмите на число, показанное на другом устройстве»: the number to pick on the phone. */
  approvalNumber?: string | null;
  message?: string | null;
  retryAt?: number | null;
  updatedAt: string;
};

export type IgBridgeStatus = IgBridgeState & { online: boolean };

/**
 * Commands for the Instagram bridge. `login` / `code` carry the password / code: they are only
 * passed to a connected bridge and never stored (not even in Durable Object storage).
 */
export type IgBridgeCommand =
  | { action: 'login'; username: string; password: string }
  | { action: 'code'; code: string }
  | { action: 'approved' | 'retry' | 'logout' };

const BRIDGE_USER = { wa: 'wa-bridge', ig: 'ig-bridge' } as const;
type BridgeKind = keyof typeof BRIDGE_USER;

type SocketAttachment = {
  userId: string;
  role: Role | 'BRIDGE';
  rooms: string[];
};

type PublishedEvent = {
  room: RealtimeRoom;
  event: string;
  payload: unknown;
};

function roomName(room: RealtimeRoom): string {
  if (room.type === 'inbox' || room.type === 'bridge' || room.type === 'igbridge') return room.type;
  return `${room.type}:${room.id}`;
}

function isRole(value: string | null): value is Role {
  return value === 'ADMIN' || value === 'MANAGER' || value === 'SUPERVISOR';
}

function safeSocketSend(socket: WebSocket, value: unknown): void {
  try {
    socket.send(JSON.stringify(value));
  } catch {
    try {
      socket.close(1011, 'send failed');
    } catch {
      // Socket is already gone.
    }
  }
}

export class RealtimeDurableObject {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/publish') {
      const event = (await request.json().catch(() => null)) as PublishedEvent | null;
      if (!event || !this.isValidEvent(event)) {
        return Response.json({ error: 'invalid_event' }, { status: 400 });
      }
      this.broadcast(event);
      return Response.json({ ok: true });
    }

    if (url.pathname === '/bridge/state') {
      if (request.method === 'POST') {
        const next = (await request.json().catch(() => null)) as BridgeState | null;
        if (!next || typeof next.state !== 'string') {
          return Response.json({ error: 'invalid_state' }, { status: 400 });
        }
        await this.state.storage.put('bridge:state', next);
        return Response.json({ ok: true });
      }
      return Response.json(await this.bridgeStatus());
    }

    if (request.method === 'POST' && url.pathname === '/bridge/command') {
      const command = (await request.json().catch(() => null)) as BridgeCommand | null;
      if (!command || !['start', 'relogin', 'logout'].includes(command.action)) {
        return Response.json({ error: 'invalid_command' }, { status: 400 });
      }
      const delivered = this.sendToBridge({ event: 'wa.command', data: command }, 'wa');
      // Keep the latest command so a bridge that is offline now runs it when it reconnects.
      if (!delivered) await this.state.storage.put('bridge:command', command);
      else await this.state.storage.delete('bridge:command');
      return Response.json({ ok: true, delivered });
    }

    if (url.pathname === '/igbridge/state') {
      if (request.method === 'POST') {
        const next = (await request.json().catch(() => null)) as IgBridgeState | null;
        if (!next || typeof next.state !== 'string') {
          return Response.json({ error: 'invalid_state' }, { status: 400 });
        }
        await this.state.storage.put('igbridge:state', next);
        return Response.json({ ok: true });
      }
      const saved = await this.state.storage.get<IgBridgeState>('igbridge:state');
      return Response.json({
        ...(saved ?? { state: 'DISCONNECTED', updatedAt: new Date(0).toISOString() }),
        online: this.bridgeSockets('ig').length > 0,
      } satisfies IgBridgeStatus);
    }

    if (request.method === 'POST' && url.pathname === '/igbridge/command') {
      const command = (await request.json().catch(() => null)) as IgBridgeCommand | null;
      if (!command || !['login', 'code', 'approved', 'retry', 'logout'].includes(command.action)) {
        return Response.json({ error: 'invalid_command' }, { status: 400 });
      }
      const delivered = this.sendToBridge({ event: 'ig.command', data: command }, 'ig');
      // Only «logout» waits for an offline bridge; secrets are never kept.
      if (!delivered && command.action === 'logout') {
        await this.state.storage.put('igbridge:command', { action: 'logout' });
      }
      if (delivered && command.action === 'logout') await this.state.storage.delete('igbridge:command');
      return Response.json({ ok: true, delivered });
    }

    if (request.method === 'GET' && url.pathname === '/igbridge/connect') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('WebSocket upgrade required', { status: 426 });
      }
      for (const socket of this.bridgeSockets('ig')) {
        try {
          socket.close(4000, 'replaced');
        } catch {
          // already gone
        }
      }
      const pair = new WebSocketPair();
      const server = pair[1];
      server.serializeAttachment({ userId: BRIDGE_USER.ig, role: 'BRIDGE', rooms: ['igbridge'] } satisfies SocketAttachment);
      this.state.acceptWebSocket(server);
      safeSocketSend(server, { event: 'connected', data: { bridge: true } });
      const pending = await this.state.storage.get<IgBridgeCommand>('igbridge:command');
      if (pending) {
        safeSocketSend(server, { event: 'ig.command', data: pending });
        await this.state.storage.delete('igbridge:command');
      }
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (request.method === 'GET' && url.pathname === '/bridge/connect') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('WebSocket upgrade required', { status: 426 });
      }
      // One bridge at a time: a new connection replaces a stale one.
      for (const socket of this.bridgeSockets('wa')) {
        try {
          socket.close(4000, 'replaced');
        } catch {
          // already gone
        }
      }
      const pair = new WebSocketPair();
      const server = pair[1];
      server.serializeAttachment({ userId: BRIDGE_USER.wa, role: 'BRIDGE', rooms: ['bridge'] } satisfies SocketAttachment);
      this.state.acceptWebSocket(server);
      safeSocketSend(server, { event: 'connected', data: { bridge: true } });
      const pending = await this.state.storage.get<BridgeCommand>('bridge:command');
      if (pending) {
        safeSocketSend(server, { event: 'wa.command', data: pending });
        await this.state.storage.delete('bridge:command');
      }
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket upgrade required', { status: 426 });
    }

    const userId = request.headers.get('x-realtime-user-id') ?? '';
    const role = request.headers.get('x-realtime-user-role');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId) || !isRole(role)) {
      return new Response('Unauthorized', { status: 401 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const attachment: SocketAttachment = {
      userId,
      role,
      rooms: [`user:${userId}`, 'inbox'],
    };
    server.serializeAttachment(attachment);
    this.state.acceptWebSocket(server);
    safeSocketSend(server, { event: 'connected', data: { userId } });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw = typeof message === 'string'
      ? message
      : new TextDecoder().decode(message);
    if (raw.length > 4096) {
      socket.close(1009, 'message too large');
      return;
    }

    let input: { event?: unknown; data?: unknown; body?: unknown };
    try {
      input = JSON.parse(raw) as typeof input;
    } catch {
      safeSocketSend(socket, { event: 'error', data: { message: 'Invalid message' } });
      return;
    }

    const event = typeof input.event === 'string' ? input.event : '';
    const data = (input.data ?? input.body) as { conversationId?: unknown } | undefined;
    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) {
      socket.close(1008, 'missing session');
      return;
    }
    if (event === 'ping') {
      safeSocketSend(socket, { event: 'pong', data: { at: new Date().toISOString() } });
      return;
    }
    if (attachment.role === 'BRIDGE') {
      safeSocketSend(socket, { event: 'error', data: { message: 'Unsupported event' } });
      return;
    }

    if (event === 'conversation:subscribe' || event === 'conversation:unsubscribe') {
      const conversationId = typeof data?.conversationId === 'string' ? data.conversationId : '';
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(conversationId)) {
        safeSocketSend(socket, { event, data: { ok: false } });
        return;
      }

      const room = `conversation:${conversationId}`;
      if (event === 'conversation:unsubscribe') {
        attachment.rooms = attachment.rooms.filter((item) => item !== room);
        socket.serializeAttachment(attachment);
        safeSocketSend(socket, { event, data: { ok: true } });
        return;
      }

      if (!(await this.canReadConversation(attachment, conversationId))) {
        safeSocketSend(socket, { event, data: { ok: false } });
        return;
      }
      if (!attachment.rooms.includes(room)) attachment.rooms.push(room);
      socket.serializeAttachment(attachment);
      safeSocketSend(socket, { event, data: { ok: true } });
      return;
    }

    safeSocketSend(socket, { event: 'error', data: { message: 'Unsupported event' } });
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    const attachment = socket.deserializeAttachment() as SocketAttachment | null;
    try {
      socket.close();
    } catch {
      // Already closed by the peer.
    }
    if (attachment?.role === 'BRIDGE') {
      const kind: BridgeKind = attachment.userId === BRIDGE_USER.ig ? 'ig' : 'wa';
      if (this.bridgeSockets(kind).every((item) => item === socket)) {
        this.broadcast({
          room: { type: 'inbox' },
          event: kind === 'ig' ? 'messaging.igbridge' : 'messaging.bridge',
          payload: { online: false },
        });
      }
    }
  }

  webSocketError(socket: WebSocket): void {
    try {
      socket.close(1011, 'socket error');
    } catch {
      // Already closed.
    }
  }

  /** Every staff member may open every chat (see conversations routes); only the id is checked. */
  private async canReadConversation(
    _attachment: SocketAttachment,
    conversationId: string,
  ): Promise<boolean> {
    return /^[A-Za-z0-9_-]{1,64}$/.test(conversationId);
  }

  private bridgeSockets(kind: BridgeKind): WebSocket[] {
    return this.state.getWebSockets().filter((socket) => {
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      if (attachment?.role !== 'BRIDGE') return false;
      // Sockets from before the Instagram bridge existed carry no other id: they are WhatsApp.
      return kind === 'ig' ? attachment.userId === BRIDGE_USER.ig : attachment.userId !== BRIDGE_USER.ig;
    });
  }

  private sendToBridge(value: unknown, kind: BridgeKind): boolean {
    let delivered = false;
    for (const socket of this.bridgeSockets(kind)) {
      try {
        socket.send(JSON.stringify(value));
        delivered = true;
      } catch {
        // dead socket; the bridge will reconnect
      }
    }
    return delivered;
  }

  private async bridgeStatus(): Promise<BridgeStatus> {
    const saved = await this.state.storage.get<BridgeState>('bridge:state');
    return {
      ...(saved ?? { state: 'DISCONNECTED', updatedAt: new Date(0).toISOString() }),
      online: this.bridgeSockets('wa').length > 0,
    };
  }

  private isValidEvent(event: PublishedEvent): boolean {
    if (
      !event ||
      typeof event.event !== 'string' ||
      !/^[a-z][a-z0-9_.:-]{0,79}$/i.test(event.event)
    ) {
      return false;
    }
    if (JSON.stringify(event.payload)?.length > 48 * 1024) return false;
    if (event.room?.type === 'inbox' || event.room?.type === 'bridge' || event.room?.type === 'igbridge') return true;
    return (
      (event.room?.type === 'user' || event.room?.type === 'conversation') &&
      typeof event.room.id === 'string' &&
      /^[A-Za-z0-9_-]{1,64}$/.test(event.room.id)
    );
  }

  private broadcast(event: PublishedEvent): void {
    const targetRoom = roomName(event.room);
    const rooms = new Set([targetRoom]);
    if (event.room.type === 'conversation') rooms.add('inbox');
    const payload = JSON.stringify({ event: event.event, data: event.payload });

    for (const socket of this.state.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      if (!attachment || !attachment.rooms.some((room) => rooms.has(room))) continue;
      try {
        socket.send(payload);
      } catch {
        try {
          socket.close(1011, 'send failed');
        } catch {
          // Already closed.
        }
      }
    }
  }
}

export async function publishRealtimeEvent(
  env: Env,
  room: RealtimeRoom,
  event: string,
  payload: unknown,
): Promise<void> {
  if (!env.REALTIME) return;
  const id = env.REALTIME.idFromName('kadamedu-realtime-v1');
  const stub = env.REALTIME.get(id);
  const response = await stub.fetch('https://realtime.internal/publish', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room, event, payload } satisfies PublishedEvent),
  });
  if (!response.ok) throw new Error(`Realtime publish failed (${response.status})`);
}

export type { RealtimeRoom };

export function publishFromContext(
  c: import('hono').Context<AppEnv>,
  room: RealtimeRoom,
  event: string,
  payload: unknown,
): void {
  const promise = publishRealtimeEvent(c.env, room, event, payload).catch(() => undefined);
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    void promise;
  }
}

function realtimeStub(env: Env) {
  if (!env.REALTIME) return null;
  return env.REALTIME.get(env.REALTIME.idFromName('kadamedu-realtime-v1'));
}

/** WhatsApp bridge status: last reported state plus whether its socket is connected right now. */
export async function getBridgeStatus(env: Env): Promise<BridgeStatus> {
  const stub = realtimeStub(env);
  const fallback: BridgeStatus = { state: 'DISCONNECTED', updatedAt: new Date(0).toISOString(), online: false };
  if (!stub) return fallback;
  try {
    const response = await stub.fetch('https://realtime.internal/bridge/state');
    return response.ok ? ((await response.json()) as BridgeStatus) : fallback;
  } catch {
    return fallback;
  }
}

export async function saveBridgeState(env: Env, state: BridgeState): Promise<void> {
  const stub = realtimeStub(env);
  if (!stub) return;
  await stub.fetch('https://realtime.internal/bridge/state', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(state),
  });
}

/** Send a command to the bridge; kept until it reconnects if it is offline. */
export async function sendBridgeCommand(
  env: Env,
  action: BridgeCommand['action'],
): Promise<{ delivered: boolean }> {
  const stub = realtimeStub(env);
  if (!stub) return { delivered: false };
  const response = await stub.fetch('https://realtime.internal/bridge/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, at: new Date().toISOString() } satisfies BridgeCommand),
  });
  const body = (await response.json().catch(() => ({}))) as { delivered?: boolean };
  return { delivered: Boolean(body.delivered) };
}

/** Forward the bridge's WebSocket upgrade to the Durable Object. */
export function connectBridgeSocket(env: Env): Promise<Response> | null {
  const stub = realtimeStub(env);
  if (!stub) return null;
  return stub.fetch(new Request('https://realtime.internal/bridge/connect', {
    method: 'GET',
    headers: { Upgrade: 'websocket' },
  }));
}

/** Instagram bridge status: last reported state plus whether its socket is connected right now. */
export async function getIgBridgeStatus(env: Env): Promise<IgBridgeStatus> {
  const stub = realtimeStub(env);
  const fallback: IgBridgeStatus = { state: 'DISCONNECTED', updatedAt: new Date(0).toISOString(), online: false };
  if (!stub) return fallback;
  try {
    const response = await stub.fetch('https://realtime.internal/igbridge/state');
    return response.ok ? ((await response.json()) as IgBridgeStatus) : fallback;
  } catch {
    return fallback;
  }
}

export async function saveIgBridgeState(env: Env, state: IgBridgeState): Promise<void> {
  const stub = realtimeStub(env);
  if (!stub) return;
  await stub.fetch('https://realtime.internal/igbridge/state', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(state),
  });
}

/** Pass a command to the Instagram bridge. Secrets go only to a bridge that is online right now. */
export async function sendIgBridgeCommand(env: Env, command: IgBridgeCommand): Promise<{ delivered: boolean }> {
  const stub = realtimeStub(env);
  if (!stub) return { delivered: false };
  const response = await stub.fetch('https://realtime.internal/igbridge/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(command),
  });
  const body = (await response.json().catch(() => ({}))) as { delivered?: boolean };
  return { delivered: Boolean(body.delivered) };
}

export function connectIgBridgeSocket(env: Env): Promise<Response> | null {
  const stub = realtimeStub(env);
  if (!stub) return null;
  return stub.fetch(new Request('https://realtime.internal/igbridge/connect', {
    method: 'GET',
    headers: { Upgrade: 'websocket' },
  }));
}
