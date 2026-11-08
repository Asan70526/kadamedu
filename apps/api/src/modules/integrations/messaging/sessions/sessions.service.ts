import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';

export type MessagingProvider = 'baileys' | 'gramjs' | 'meta';

@Injectable()
export class SessionsService implements OnModuleInit {
  private readonly logger = new Logger(SessionsService.name);
  private key!: Buffer;
  private rootDir!: string;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const secret = this.config.get<string>('ENCRYPTION_KEY', '');
    if (!secret) {
      throw new Error('ENCRYPTION_KEY is required for messaging sessions');
    }
    this.key = createHash('sha256').update(secret).digest();
    this.rootDir = this.config.get<string>(
      'MESSAGING_SESSIONS_DIR',
      join(process.cwd(), '.data', 'messaging'),
    );
  }

  sessionDir(provider: MessagingProvider, channelId: string): string {
    return join(this.rootDir, provider, channelId);
  }

  async ensureDir(provider: MessagingProvider, channelId: string): Promise<string> {
    const dir = this.sessionDir(provider, channelId);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  encrypt(plain: string | Buffer): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const input = typeof plain === 'string' ? Buffer.from(plain, 'utf8') : plain;
    const encrypted = Buffer.concat([cipher.update(input), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, encrypted]).toString('base64');
  }

  decrypt(payload: string): Buffer {
    const raw = Buffer.from(payload, 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  decryptToString(payload: string): string {
    return this.decrypt(payload).toString('utf8');
  }

  async writeEncryptedJson(provider: MessagingProvider, channelId: string, fileName: string, value: unknown) {
    const dir = await this.ensureDir(provider, channelId);
    const encrypted = this.encrypt(JSON.stringify(value));
    await fs.writeFile(join(dir, `${fileName}.enc`), encrypted, 'utf8');
  }

  async readEncryptedJson<T>(
    provider: MessagingProvider,
    channelId: string,
    fileName: string,
  ): Promise<T | null> {
    const path = join(this.sessionDir(provider, channelId), `${fileName}.enc`);
    try {
      const payload = await fs.readFile(path, 'utf8');
      return JSON.parse(this.decryptToString(payload)) as T;
    } catch {
      return null;
    }
  }

  async writeEncryptedText(provider: MessagingProvider, channelId: string, fileName: string, value: string) {
    const dir = await this.ensureDir(provider, channelId);
    await fs.writeFile(join(dir, `${fileName}.enc`), this.encrypt(value), 'utf8');
  }

  async readEncryptedText(
    provider: MessagingProvider,
    channelId: string,
    fileName: string,
  ): Promise<string | null> {
    const path = join(this.sessionDir(provider, channelId), `${fileName}.enc`);
    try {
      return this.decryptToString(await fs.readFile(path, 'utf8'));
    } catch {
      return null;
    }
  }

  async wipe(provider: MessagingProvider, channelId: string): Promise<void> {
    const dir = this.sessionDir(provider, channelId);
    try {
      await fs.rm(dir, { recursive: true, force: true });
    } catch (error) {
      this.logger.warn(`Failed to wipe session ${provider}/${channelId}: ${String(error)}`);
    }
  }
}
