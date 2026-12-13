import { serviceUnavailable } from '../../lib/errors';

export type WhatsAppCloudCredentials = {
  accessToken: string;
  phoneNumberId: string;
  wabaId?: string;
  mode?: 'coexistence' | 'cloud';
  displayPhoneNumber?: string | null;
  verifiedName?: string | null;
};

export type TelegramBotCredentials = {
  botToken: string;
  webhookSecret: string;
  botId?: string;
  username?: string;
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function encryptionKey(env: Env): Promise<CryptoKey> {
  const material =
    env.CREDENTIALS_ENCRYPTION_KEY?.trim() ||
    env.SUPABASE_SECRET_KEY?.trim() ||
    env.META_APP_SECRET?.trim();
  if (!material) {
    throw serviceUnavailable('Не задан ключ шифрования credentials (CREDENTIALS_ENCRYPTION_KEY).');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptCredentials(
  env: Env,
  value: WhatsAppCloudCredentials | TelegramBotCredentials,
): Promise<string> {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(encrypted))}`;
}

export async function decryptCredentials<T extends object>(
  env: Env,
  payload: string | null | undefined,
): Promise<T | null> {
  if (!payload?.trim()) return null;
  const [version, ivPart, dataPart] = payload.split(':');
  if (version !== 'v1' || !ivPart || !dataPart) return null;
  try {
    const key = await encryptionKey(env);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(ivPart) },
      key,
      base64ToBytes(dataPart),
    );
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}

export function randomWebhookSecret(): string {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(32)))
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 48);
}
