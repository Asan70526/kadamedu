import { getToken, getWsUrl, refreshSession } from './api';

/** True when the JWT's exp is past (with a small skew), or it cannot be read. */
function isTokenExpired(token: string, skewSeconds = 30): boolean {
  try {
    const part = token.split('.')[1];
    if (!part) return true;
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    if (typeof exp !== 'number') return false;
    return exp * 1000 <= Date.now() + skewSeconds * 1000;
  } catch {
    return false;
  }
}

type Listener = (...args: any[]) => void;

/** Small event-shaped adapter for the Worker WebSocket realtime endpoint. */
export class RealtimeSocket {
  connected = false;
  private readonly listeners = new Map<string, Set<Listener>>();
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private closed = false;
  private reconnectDelay = 1000;

  constructor(private readonly token: string) {
    this.connect();
  }

  on(event: string, listener: Listener): this {
    const listeners = this.listeners.get(event) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(event, listeners);
    return this;
  }

  emit(event: string, data?: unknown): this {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ event, data }));
    }
    return this;
  }

  removeAllListeners(): this {
    this.listeners.clear();
    return this;
  }

  disconnect(): this {
    this.closed = true;
    this.connected = false;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.socket?.close(1000, 'client disconnect');
    this.socket = null;
    return this;
  }

  /**
   * The access token is refreshed by REST calls into localStorage, so the token
   * passed to the constructor goes stale. Always use the latest one, and refresh
   * it first when it has expired, or every reconnect would fail with 401.
   */
  private async currentToken(): Promise<string> {
    const latest = getToken() || this.token;
    if (!isTokenExpired(latest)) return latest;
    return (await refreshSession()) || latest;
  }

  private connect(): void {
    if (this.closed) return;
    void this.currentToken().then((token) => this.open(token));
  }

  private open(token: string): void {
    if (this.closed) return;
    const base = getWsUrl().replace(/\/api\/v1$/i, '').replace(/\/+$/, '');
    const url = new URL(`${base}/api/v1/realtime`, window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', token);

    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket || this.closed) return;
      this.connected = true;
      this.reconnectDelay = 1000;
      this.dispatch('connect');
    };
    socket.onmessage = (message) => {
      if (typeof message.data !== 'string') return;
      try {
        const parsed = JSON.parse(message.data) as { event?: unknown; data?: unknown };
        if (typeof parsed.event !== 'string' || parsed.event === 'connected') return;
        this.dispatch(parsed.event, parsed.data);
      } catch {
        // Ignore malformed server messages.
      }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected) this.dispatch('disconnect');
      this.scheduleReconnect();
    };
    socket.onerror = () => socket.close();
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30_000);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private dispatch(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      try {
        listener(...args);
      } catch {
        // A UI listener must not prevent delivery to other listeners.
      }
    }
  }
}

export function connectRealtime(token: string): RealtimeSocket {
  return new RealtimeSocket(token);
}
