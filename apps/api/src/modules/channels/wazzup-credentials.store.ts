import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

export type ChannelKeyType = 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM';

type Stored = {
  apiKey?: string;
  keys?: Partial<Record<ChannelKeyType, string>>;
  updatedAt?: string;
};

const TYPES: ChannelKeyType[] = ['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'];

function storePath(): string {
  return join(process.cwd(), '.data', 'wazzup.json');
}

function readStore(): Stored {
  const file = storePath();
  try {
    if (!existsSync(file)) return {};
    return JSON.parse(readFileSync(file, 'utf8')) as Stored;
  } catch {
    return {};
  }
}

function writeStore(data: Stored): void {
  const file = storePath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2)}\n`, 'utf8');
}

function syncEnvFallback(apiKey: string): void {
  const envPaths = [
    join(process.cwd(), '../../.env'),
    join(process.cwd(), '.env'),
    join(__dirname, '../../../../../.env'),
  ];
  for (const envPath of envPaths) {
    try {
      if (!existsSync(envPath)) continue;
      const text = readFileSync(envPath, 'utf8');
      const next = text.includes('WAZZUP_API_KEY=')
        ? text.replace(/^WAZZUP_API_KEY=.*$/m, `WAZZUP_API_KEY=${apiKey}`)
        : `${text.trimEnd()}\nWAZZUP_API_KEY=${apiKey}\n`;
      writeFileSync(envPath, next, 'utf8');
      break;
    } catch {
      /* ignore */
    }
  }
}

/** Legacy single key + per-channel keys. */
export function loadChannelKeys(): Partial<Record<ChannelKeyType, string>> {
  const stored = readStore();
  const keys: Partial<Record<ChannelKeyType, string>> = { ...(stored.keys ?? {}) };
  const legacy = stored.apiKey?.trim();
  if (legacy) {
    for (const type of TYPES) {
      if (!keys[type]) keys[type] = legacy;
    }
  }
  return keys;
}

export function loadWazzupApiKey(): string {
  const keys = loadChannelKeys();
  return keys.WHATSAPP || keys.TELEGRAM || keys.INSTAGRAM || '';
}

export function saveChannelApiKey(type: ChannelKeyType, apiKey: string): void {
  const trimmed = apiKey.trim();
  const stored = readStore();
  const keys = { ...(stored.keys ?? {}) };
  if (trimmed) keys[type] = trimmed;
  else delete keys[type];
  writeStore({ ...stored, keys, apiKey: trimmed || stored.apiKey });
  if (trimmed) syncEnvFallback(trimmed);
}

export function saveWazzupApiKey(apiKey: string): void {
  const trimmed = apiKey.trim();
  const keys: Partial<Record<ChannelKeyType, string>> = {};
  if (trimmed) {
    for (const type of TYPES) keys[type] = trimmed;
  }
  writeStore({ apiKey: trimmed, keys });
  syncEnvFallback(trimmed);
}
