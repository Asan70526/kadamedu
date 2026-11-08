import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

export type GreenApiCredentials = {
  apiUrl: string;
  mediaUrl?: string;
  idInstance: string;
  apiTokenInstance: string;
};

type Stored = GreenApiCredentials & { updatedAt?: string };

export class GreenApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'GreenApiError';
  }
}

function storePath() {
  return join(process.cwd(), '.data', 'green-api.json');
}

function loadStored(): GreenApiCredentials | null {
  try {
    const file = storePath();
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Stored;
    if (!raw?.idInstance || !raw?.apiTokenInstance || !raw?.apiUrl) return null;
    return {
      apiUrl: raw.apiUrl.replace(/\/+$/, ''),
      mediaUrl: raw.mediaUrl?.replace(/\/+$/, ''),
      idInstance: String(raw.idInstance).trim(),
      apiTokenInstance: raw.apiTokenInstance.trim(),
    };
  } catch {
    return null;
  }
}

function saveStored(creds: GreenApiCredentials): void {
  const file = storePath();
  mkdirSync(dirname(file), { recursive: true });
  const payload: Stored = { ...creds, updatedAt: new Date().toISOString() };
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

@Injectable()
export class GreenApiService implements OnModuleInit {
  private readonly logger = new Logger(GreenApiService.name);
  private creds: GreenApiCredentials | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    this.creds =
      loadStored() ||
      (() => {
        const apiUrl = this.config.get<string>('GREEN_API_URL', '').trim();
        const idInstance = this.config.get<string>('GREEN_API_ID_INSTANCE', '').trim();
        const apiTokenInstance = this.config.get<string>('GREEN_API_TOKEN', '').trim();
        if (!apiUrl || !idInstance || !apiTokenInstance) return null;
        return { apiUrl: apiUrl.replace(/\/+$/, ''), idInstance, apiTokenInstance };
      })();
    if (this.creds) this.logger.log(`Green-API loaded · instance ${this.creds.idInstance}`);
  }

  isConfigured(): boolean {
    return Boolean(this.creds?.apiTokenInstance && this.creds.idInstance && this.creds.apiUrl);
  }

  get credentials(): GreenApiCredentials | null {
    return this.creds;
  }

  keyHint(): string | null {
    const token = this.creds?.apiTokenInstance;
    if (!token) return null;
    return `••••${token.slice(-4)}`;
  }

  configure(input: GreenApiCredentials): void {
    const next: GreenApiCredentials = {
      apiUrl: input.apiUrl.trim().replace(/\/+$/, ''),
      mediaUrl: input.mediaUrl?.trim().replace(/\/+$/, ''),
      idInstance: String(input.idInstance).trim(),
      apiTokenInstance: input.apiTokenInstance.trim(),
    };
    if (!next.apiUrl || !next.idInstance || next.apiTokenInstance.length < 16) {
      throw new GreenApiError('Неполные данные Green-API', 400, 'GREEN_API_BAD_CREDS');
    }
    this.creds = next;
    saveStored(next);
  }

  clear(): void {
    this.creds = null;
    try {
      const file = storePath();
      if (existsSync(file)) writeFileSync(file, '{}\n', 'utf8');
    } catch {
      /* ignore */
    }
  }

  assertConfigured(): void {
    if (!this.isConfigured()) {
      throw new GreenApiError(
        'WhatsApp (Green-API) не настроен: укажите idInstance и apiTokenInstance в Интеграциях.',
        503,
        'GREEN_API_NOT_CONFIGURED',
      );
    }
  }

  private path(method: string): string {
    this.assertConfigured();
    const { apiUrl, idInstance, apiTokenInstance } = this.creds!;
    // Green-API: /waInstance{id}/{method}/{token}[?query]
    const [methodName, query] = method.split('?');
    const base = `${apiUrl}/waInstance${idInstance}/${methodName}/${apiTokenInstance}`;
    return query ? `${base}?${query}` : base;
  }

  async getStateInstance(): Promise<{ stateInstance: string }> {
    return this.request('GET', 'getStateInstance');
  }

  async getWaSettings(): Promise<{ phone?: string; wid?: string; stateInstance?: string }> {
    return this.request('GET', 'getWaSettings');
  }

  async sendMessage(chatId: string, message: string): Promise<{ idMessage: string }> {
    const data = await this.request<{ idMessage?: string }>('POST', 'sendMessage', {
      chatId,
      message,
    });
    if (!data?.idMessage) {
      throw new GreenApiError('Green-API не вернул idMessage', 502, 'GREEN_API_BAD_RESPONSE');
    }
    return { idMessage: data.idMessage };
  }

  async receiveNotification(receiveTimeout = 5): Promise<{
    receiptId: number;
    body: Record<string, unknown>;
  } | null> {
    const data = await this.request<{ receiptId?: number; body?: Record<string, unknown> } | null>(
      'GET',
      `receiveNotification?receiveTimeout=${receiveTimeout}`,
    );
    if (!data?.receiptId || !data.body) return null;
    return { receiptId: data.receiptId, body: data.body };
  }

  async deleteNotification(receiptId: number): Promise<void> {
    await this.request('DELETE', `deleteNotification/${receiptId}`);
  }

  async getChats(): Promise<Array<{ id: string; name?: string; type?: string }>> {
    try {
      const data = await this.request<Array<{ id: string; name?: string; type?: string }>>(
        'POST',
        'getChats',
        {},
      );
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  /** HTTP-очередь уведомлений вместо webhookUrl (нужно для локальной разработки). */
  async enableHttpReceiving(): Promise<void> {
    await this.request('POST', 'setSettings', {
      webhookUrl: '',
      incomingWebhook: 'yes',
      outgoingWebhook: 'yes',
      outgoingMessageWebhook: 'yes',
      outgoingAPIMessageWebhook: 'yes',
      stateWebhook: 'yes',
    });
  }

  async getPhone(): Promise<string | null> {
    try {
      const settings = await this.getWaSettings();
      return settings.phone ? String(settings.phone) : null;
    } catch {
      return null;
    }
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    methodPath: string,
    body?: unknown,
  ): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const response = await fetch(this.path(methodPath), {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      let payload: unknown = null;
      if (text) {
        try {
          payload = JSON.parse(text) as unknown;
        } catch {
          payload = text;
        }
      }
      if (!response.ok) {
        const err = (payload ?? {}) as { message?: string; code?: string };
        throw new GreenApiError(
          err.message || `Green-API HTTP ${response.status}`,
          response.status,
          err.code,
        );
      }
      return payload as T;
    } catch (error) {
      if (error instanceof GreenApiError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new GreenApiError('Green-API не ответил вовремя', 504, 'GREEN_API_TIMEOUT');
      }
      throw new GreenApiError(
        error instanceof Error ? error.message : 'Ошибка Green-API',
        502,
        'GREEN_API_NETWORK',
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}
