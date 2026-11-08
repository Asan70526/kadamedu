import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  loadChannelKeys,
  loadWazzupApiKey,
  saveChannelApiKey,
  saveWazzupApiKey,
  type ChannelKeyType,
} from './wazzup-credentials.store';

export class WazzupError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'WazzupError';
  }
}

export interface WazzupChannel {
  channelId: string;
  transport: string;
  plainId: string;
  state: string;
}

export interface WazzupSendResult {
  messageId: string;
  chatId?: string;
}

export interface WazzupWebhookSettings {
  webhooksUri?: string | null;
  subscriptions?: Record<string, boolean>;
}

interface WazzupErrorBody {
  error?: string;
  description?: string;
  message?: string;
}

const CHAT_TO_TYPE: Record<string, ChannelKeyType> = {
  whatsapp: 'WHATSAPP',
  instagram: 'INSTAGRAM',
  telegram: 'TELEGRAM',
};

/**
 * Thin client for Wazzup User API v3 with per-messenger API keys.
 */
@Injectable()
export class WazzupService implements OnModuleInit {
  private readonly logger = new Logger(WazzupService.name);
  private keys: Partial<Record<ChannelKeyType, string>> = {};

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    this.keys = loadChannelKeys();
    const legacy = loadWazzupApiKey() || this.config.get<string>('WAZZUP_API_KEY', '').trim();
    if (legacy) {
      for (const type of ['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'] as ChannelKeyType[]) {
        if (!this.keys[type]) this.keys[type] = legacy;
      }
    }
    const configured = Object.values(this.keys).filter(Boolean).length;
    if (configured) this.logger.log(`Messenger API keys loaded: ${configured}`);
  }

  get apiKey(): string {
    return (
      this.keys.WHATSAPP ||
      this.keys.TELEGRAM ||
      this.keys.INSTAGRAM ||
      this.config.get<string>('WAZZUP_API_KEY', '').trim()
    );
  }

  get baseUrl(): string {
    return this.config.get<string>('WAZZUP_BASE_URL', 'https://api.wazzup24.com/v3').replace(/\/+$/, '');
  }

  keyFor(type?: ChannelKeyType | null): string {
    if (type && this.keys[type]?.trim()) return this.keys[type]!.trim();
    return this.apiKey;
  }

  keyHint(type: ChannelKeyType): string | null {
    const key = this.keys[type]?.trim();
    if (!key) return null;
    return `••••${key.slice(-4)}`;
  }

  isTypeConfigured(type: ChannelKeyType): boolean {
    if (this.keys[type]?.trim()) return true;
    // Legacy single env key counts for all messengers until per-channel keys are set.
    const anyStored = Object.values(this.keys).some((value) => Boolean(value?.trim()));
    if (anyStored) return false;
    return Boolean(this.config.get<string>('WAZZUP_API_KEY', '').trim());
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  configureChannelApiKey(type: ChannelKeyType, apiKey: string): void {
    const trimmed = apiKey.trim();
    if (trimmed.length < 8) {
      throw new WazzupError('API-ключ слишком короткий', 400, 'WAZZUP_BAD_KEY');
    }
    this.keys[type] = trimmed;
    saveChannelApiKey(type, trimmed);
  }

  /** @deprecated use configureChannelApiKey */
  configureApiKey(apiKey: string): void {
    const trimmed = apiKey.trim();
    if (trimmed.length < 8) {
      throw new WazzupError('API-ключ слишком короткий', 400, 'WAZZUP_BAD_KEY');
    }
    for (const type of ['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'] as ChannelKeyType[]) {
      this.keys[type] = trimmed;
    }
    saveWazzupApiKey(trimmed);
  }

  clearApiKey(): void {
    this.keys = {};
    saveWazzupApiKey('');
  }

  clearChannelApiKey(type: ChannelKeyType): void {
    delete this.keys[type];
    saveChannelApiKey(type, '');
  }

  assertConfigured(type?: ChannelKeyType): void {
    if (!(type ? this.keyFor(type) : this.apiKey)) {
      throw new WazzupError(
        type
          ? `API-ключ для ${type} не настроен. Откройте «Интеграции» и подключите канал.`
          : 'Интеграции не настроены: укажите API-ключ в меню «Интеграции».',
        503,
        'WAZZUP_NOT_CONFIGURED',
      );
    }
  }

  async listChannels(type?: ChannelKeyType): Promise<WazzupChannel[]> {
    this.assertConfigured(type);
    const data = await this.request<WazzupChannel[]>('GET', '/channels', undefined, type);
    if (!Array.isArray(data)) return [];
    return data.filter((channel) => Boolean(channel?.channelId));
  }

  async sendMessage(input: {
    channelId: string;
    chatType: 'whatsapp' | 'instagram' | 'telegram';
    chatId: string;
    text?: string;
    contentUri?: string;
    crmMessageId?: string;
    crmUserId?: string;
    refMessageId?: string;
  }): Promise<WazzupSendResult> {
    const type = CHAT_TO_TYPE[input.chatType];
    this.assertConfigured(type);
    const data = await this.request<WazzupSendResult>('POST', '/message', input, type);
    if (!data?.messageId) {
      throw new WazzupError('API не вернул идентификатор сообщения', 502, 'WAZZUP_BAD_RESPONSE');
    }
    return data;
  }

  async getWebhooks(type?: ChannelKeyType): Promise<WazzupWebhookSettings> {
    this.assertConfigured(type);
    return this.request<WazzupWebhookSettings>('GET', '/webhooks', undefined, type);
  }

  async setWebhooks(webhooksUri: string, type?: ChannelKeyType): Promise<void> {
    this.assertConfigured(type);
    await this.request(
      'PATCH',
      '/webhooks',
      {
        webhooksUri,
        subscriptions: {
          messagesAndStatuses: true,
          contactsAndDealsCreation: false,
          channelsUpdates: true,
          templateStatus: false,
        },
      },
      type,
    );
  }

  private async request<T = unknown>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    type?: ChannelKeyType,
  ): Promise<T> {
    const key = this.keyFor(type);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${key}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      let payload: unknown = undefined;
      if (text) {
        try {
          payload = JSON.parse(text) as unknown;
        } catch {
          payload = text;
        }
      }

      if (!response.ok) {
        const errorBody = (payload ?? {}) as WazzupErrorBody;
        const description =
          errorBody.description || errorBody.message || `API вернул HTTP ${response.status}`;
        this.logger.warn(`Wazzup ${method} ${path} failed: ${response.status} ${description}`);
        throw new WazzupError(description, response.status, errorBody.error);
      }

      return payload as T;
    } catch (error) {
      if (error instanceof WazzupError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new WazzupError('API не ответил за 20 секунд', 504, 'WAZZUP_TIMEOUT');
      }
      throw new WazzupError(
        error instanceof Error ? error.message : 'Ошибка соединения с API мессенджера',
        502,
        'WAZZUP_NETWORK_ERROR',
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}
