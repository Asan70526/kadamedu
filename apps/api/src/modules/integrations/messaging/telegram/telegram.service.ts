import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChannelStatus, ChannelType } from '@prisma/client';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { NewMessage, type NewMessageEvent } from 'telegram/events';
import QRCode from 'qrcode';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { MessagingGateway } from '../messaging.gateway';
import { SessionsService } from '../sessions/sessions.service';
import type { MessagingService } from '../messaging.service';
import type { OutboundSendInput, OutboundSendResult } from '../messaging.types';

@Injectable()
export class TelegramService implements OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private client: TelegramClient | null = null;
  private channelId: string | null = null;
  private messaging!: MessagingService;
  private qrLoopActive = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly gateway: MessagingGateway,
  ) {}

  setMessaging(messaging: MessagingService): void {
    this.messaging = messaging;
  }

  private apiCredentials(): { apiId: number; apiHash: string } | null {
    const apiId = Number(this.config.get<string>('TELEGRAM_API_ID', ''));
    const apiHash = this.config.get<string>('TELEGRAM_API_HASH', '')?.trim() || '';
    if (!apiId || !apiHash) return null;
    return { apiId, apiHash };
  }

  async onModuleDestroy(): Promise<void> {
    this.qrLoopActive = false;
    if (this.client) {
      try {
        await this.client.disconnect();
      } catch {
        /* ignore */
      }
      this.client = null;
    }
  }

  async restore(): Promise<void> {
    const creds = this.apiCredentials();
    if (!creds) return;

    const channel = await this.prisma.channel.findFirst({
      where: {
        provider: 'gramjs',
        type: ChannelType.TELEGRAM,
        isActive: true,
        status: { in: [ChannelStatus.CONNECTED, ChannelStatus.CONNECTING] },
      },
    });
    if (!channel) return;

    const session = await this.sessions.readEncryptedText('gramjs', channel.id, 'session');
    if (!session) {
      await this.setStatus(channel.id, ChannelStatus.DISCONNECTED, 'session_missing');
      return;
    }

    try {
      await this.startClient(channel.id, session, creds);
    } catch (error) {
      this.logger.warn(`Telegram restore failed: ${String(error)}`);
      await this.setStatus(channel.id, ChannelStatus.ERROR, 'restore_failed');
    }
  }

  isReady(): boolean {
    return Boolean(this.client?.connected);
  }

  async connect(userId: string): Promise<{ channelId: string }> {
    const creds = this.apiCredentials();
    if (!creds) {
      throw new ServiceUnavailableException(
        'Задайте TELEGRAM_API_ID и TELEGRAM_API_HASH в .env (my.telegram.org), затем перезапустите API.',
      );
    }

    let channel = await this.prisma.channel.findFirst({
      where: { provider: 'gramjs', type: ChannelType.TELEGRAM },
      orderBy: { updatedAt: 'desc' },
    });
    if (!channel) {
      channel = await this.prisma.channel.create({
        data: {
          type: ChannelType.TELEGRAM,
          name: 'Telegram',
          provider: 'gramjs',
          externalChannelId: `tg-${Date.now()}`,
          status: ChannelStatus.CONNECTING,
          statusMessage: 'qr',
          connectedByUserId: userId,
          isActive: true,
        },
      });
    } else {
      channel = await this.prisma.channel.update({
        where: { id: channel.id },
        data: {
          status: ChannelStatus.CONNECTING,
          statusMessage: 'qr',
          connectedByUserId: userId,
          isActive: true,
        },
      });
    }

    await this.startQrLogin(channel.id, creds);
    await this.emitStatus();
    return { channelId: channel.id };
  }

  async disconnect(): Promise<void> {
    this.qrLoopActive = false;
    const id = this.channelId ?? (await this.findChannelId());
    if (this.client) {
      try {
        await this.client.invoke(new Api.auth.LogOut());
      } catch {
        /* ignore */
      }
      try {
        await this.client.disconnect();
      } catch {
        /* ignore */
      }
      this.client = null;
    }
    if (id) {
      await this.sessions.wipe('gramjs', id);
      await this.prisma.channel.update({
        where: { id },
        data: {
          status: ChannelStatus.DISCONNECTED,
          statusMessage: 'logged_out',
          accountLabel: null,
          credentialsEncrypted: null,
          isActive: false,
        },
      });
    }
    this.channelId = null;
    await this.emitStatus();
  }

  async reconnect(userId: string): Promise<{ channelId: string }> {
    await this.disconnect();
    return this.connect(userId);
  }

  async send(input: OutboundSendInput): Promise<OutboundSendResult> {
    if (!this.client?.connected || !this.channelId) {
      throw new ServiceUnavailableException('Telegram не подключён. Отсканируйте QR в «Интеграции».');
    }
    if (input.channelId !== this.channelId) {
      throw new BadRequestException('Неверный Telegram-канал');
    }

    const entity = await this.client.getEntity(input.externalChatId);
    let result;
    if (input.mediaUrl) {
      const buffer = Buffer.from(await (await fetch(input.mediaUrl)).arrayBuffer());
      const mime = input.mimeType || '';
      const asVoice = mime.startsWith('audio/');
      const asMedia =
        mime.startsWith('image/') || mime.startsWith('video/') || asVoice;
      result = await this.client.sendFile(entity, {
        file: buffer,
        caption: input.text || undefined,
        forceDocument: !asMedia,
        voiceNote: asVoice,
        workers: 1,
      });
    } else if (input.text?.trim()) {
      result = await this.client.sendMessage(entity, { message: input.text.trim() });
    } else {
      throw new BadRequestException('Пустое сообщение');
    }

    const externalId = String(result.id);
    this.messaging?.markOutboundEcho(input.channelId, externalId);
    return { externalId };
  }

  async statusSnapshot() {
    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'gramjs', type: ChannelType.TELEGRAM },
      orderBy: { updatedAt: 'desc' },
    });
    const creds = this.apiCredentials();
    const ready = Boolean(this.client?.connected);
    return {
      type: 'TELEGRAM' as const,
      provider: 'gramjs' as const,
      state: (channel?.status ?? ChannelStatus.DISCONNECTED) as
        | 'DISCONNECTED'
        | 'CONNECTING'
        | 'CONNECTED'
        | 'ERROR',
      statusMessage: channel?.statusMessage ?? null,
      accountLabel: channel?.accountLabel ?? null,
      channelId: channel?.id ?? null,
      qrSupported: true,
      oauthSupported: false,
      ready,
      hint: !creds
        ? 'Нужны TELEGRAM_API_ID и TELEGRAM_API_HASH (my.telegram.org). Без них QR не генерируется.'
        : ready
          ? null
          : 'Личный аккаунт через MTProto (GramJS). Не Bot API.',
    };
  }

  private async startQrLogin(
    channelId: string,
    creds: { apiId: number; apiHash: string },
  ): Promise<void> {
    this.qrLoopActive = false;
    if (this.client) {
      try {
        await this.client.disconnect();
      } catch {
        /* ignore */
      }
      this.client = null;
    }

    const client = new TelegramClient(new StringSession(''), creds.apiId, creds.apiHash, {
      connectionRetries: 5,
    });
    await client.connect();
    this.client = client;
    this.channelId = channelId;
    this.qrLoopActive = true;

    void (async () => {
      try {
        const user = await client.signInUserWithQrCode(
          { apiId: creds.apiId, apiHash: creds.apiHash },
          {
            qrCode: async (qr) => {
              if (!this.qrLoopActive) return;
              const token = typeof qr === 'string' ? qr : Buffer.from(qr.token).toString('base64url');
              const payload = token.startsWith('tg://') ? token : `tg://login?token=${token}`;
              const qrDataUrl = await QRCode.toDataURL(payload, { margin: 1, width: 320 });
              await this.setStatus(channelId, ChannelStatus.CONNECTING, 'qr');
              this.gateway.emitQr({
                type: 'TELEGRAM',
                qr: payload,
                qrDataUrl,
                expiresAt: new Date(Date.now() + 30_000).toISOString(),
              });
              await this.emitStatus();
            },
            onError: async (err) => {
              this.logger.warn(`Telegram QR error: ${String(err)}`);
              return true;
            },
          },
        );

        const session = client.session.save() as unknown as string;
        await this.sessions.writeEncryptedText('gramjs', channelId, 'session', session);
        await this.prisma.channel.update({
          where: { id: channelId },
          data: {
            status: ChannelStatus.CONNECTED,
            statusMessage: 'connected',
            credentialsEncrypted: this.sessions.encrypt(session),
            accountLabel: user && 'username' in user && user.username
              ? `@${user.username}`
              : user && 'phone' in user && user.phone
                ? `+${user.phone}`
                : 'Telegram',
            externalChannelId: user && 'id' in user ? String(user.id) : `tg-${channelId}`,
            isActive: true,
          },
        });
        this.bindEvents(client, channelId);
        await this.emitStatus();
        this.logger.log(`Telegram connected channel=${channelId}`);
      } catch (error) {
        this.logger.warn(`Telegram QR login failed: ${String(error)}`);
        await this.setStatus(channelId, ChannelStatus.ERROR, 'qr_failed');
        await this.emitStatus();
      } finally {
        this.qrLoopActive = false;
      }
    })();
  }

  private async startClient(
    channelId: string,
    session: string,
    creds: { apiId: number; apiHash: string },
  ): Promise<void> {
    const client = new TelegramClient(new StringSession(session), creds.apiId, creds.apiHash, {
      connectionRetries: 5,
    });
    await client.connect();
    if (!(await client.checkAuthorization())) {
      await this.setStatus(channelId, ChannelStatus.DISCONNECTED, 'unauthorized');
      return;
    }
    this.client = client;
    this.channelId = channelId;
    this.bindEvents(client, channelId);
    const me = await client.getMe();
    await this.prisma.channel.update({
      where: { id: channelId },
      data: {
        status: ChannelStatus.CONNECTED,
        statusMessage: 'connected',
        accountLabel:
          me && 'username' in me && me.username
            ? `@${me.username}`
            : me && 'phone' in me && me.phone
              ? `+${me.phone}`
              : 'Telegram',
        isActive: true,
      },
    });
    await this.emitStatus();
  }

  async refreshPeer(
    externalChatId: string,
  ): Promise<{ avatarUrl?: string | null; lastSeenAt?: Date | null; online?: boolean } | null> {
    if (!this.client) return null;
    try {
      const entity = await this.client.getEntity(externalChatId);
      const presence = this.readUserPresence(entity);
      let avatarUrl: string | null = null;
      try {
        const photo = await this.client.downloadProfilePhoto(entity, { isBig: false });
        const buffer = this.photoToBuffer(photo);
        if (buffer?.length) {
          avatarUrl = `data:image/jpeg;base64,${buffer.toString('base64')}`;
        }
      } catch {
        avatarUrl = null;
      }
      return { avatarUrl, ...presence };
    } catch (error) {
      this.logger.warn(`Telegram refreshPeer failed: ${String(error)}`);
      return null;
    }
  }

  private photoToBuffer(photo: unknown): Buffer | null {
    if (!photo) return null;
    if (Buffer.isBuffer(photo)) return photo;
    if (photo instanceof Uint8Array) return Buffer.from(photo);
    if (typeof photo === 'string') return Buffer.from(photo, 'binary');
    return null;
  }

  private readUserPresence(entity: unknown): {
    lastSeenAt?: Date | null;
    online?: boolean;
  } {
    if (!entity || typeof entity !== 'object' || !('status' in entity)) return {};
    const status = (entity as { status?: Api.TypeUserStatus }).status;
    if (!status) return {};
    if (status instanceof Api.UserStatusOnline) {
      return { online: true, lastSeenAt: new Date() };
    }
    if (status instanceof Api.UserStatusOffline) {
      return {
        online: false,
        lastSeenAt: status.wasOnline ? new Date(status.wasOnline * 1000) : new Date(),
      };
    }
    if (status instanceof Api.UserStatusRecently) {
      return { online: false, lastSeenAt: new Date(Date.now() - 60 * 60 * 1000) };
    }
    if (status instanceof Api.UserStatusLastWeek) {
      return { online: false, lastSeenAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) };
    }
    if (status instanceof Api.UserStatusLastMonth) {
      return { online: false, lastSeenAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) };
    }
    return {};
  }

  private bindEvents(client: TelegramClient, channelId: string): void {
    client.addEventHandler(async (event: NewMessageEvent) => {
      if (!this.messaging) return;
      const message = event.message;
      if (!message) return;
      const chatId = message.chatId;
      if (chatId == null) return;
      const text = message.message || '';
      const outgoing = Boolean(message.out);

      // Outgoing echo from our own sendFile/sendMessage — resolve contact lightly.
      let name: string | undefined;
      let username: string | undefined;
      let phone: string | undefined;
      let avatarUrl: string | null = null;
      let presence: { lastSeenAt?: Date | null; online?: boolean } = {};

      if (!outgoing) {
        const sender = await message.getSender().catch(() => null);
        name =
          sender && 'firstName' in sender
            ? [sender.firstName, 'lastName' in sender ? sender.lastName : '']
                .filter(Boolean)
                .join(' ')
            : undefined;
        username = sender && 'username' in sender ? sender.username || undefined : undefined;
        phone = sender && 'phone' in sender ? String(sender.phone || '') : undefined;
        presence = this.readUserPresence(sender);
        if (sender) {
          try {
            const photo = await client.downloadProfilePhoto(sender, { isBig: false });
            const buffer = this.photoToBuffer(photo);
            if (buffer?.length) {
              avatarUrl = `data:image/jpeg;base64,${buffer.toString('base64')}`;
            }
          } catch {
            avatarUrl = null;
          }
        }
      }

      await this.messaging.ingestMessage({
        channelId,
        channelType: ChannelType.TELEGRAM,
        externalChatId: String(chatId),
        externalMessageId: String(message.id),
        direction: outgoing ? 'OUTBOUND' : 'INBOUND',
        text,
        type: message.media ? 'DOCUMENT' : 'TEXT',
        contactName: name || username,
        contactUsername: username,
        contactPhone: phone,
        contactAvatarUrl: avatarUrl,
        contactLastSeenAt: presence.lastSeenAt,
        contactOnline: presence.online,
        timestamp: new Date(message.date * 1000),
      });
    }, new NewMessage({}));
  }

  private async setStatus(channelId: string, status: ChannelStatus, statusMessage: string) {
    await this.prisma.channel.update({
      where: { id: channelId },
      data: { status, statusMessage },
    });
  }

  private async emitStatus(): Promise<void> {
    const snap = await this.statusSnapshot();
    this.gateway.emitStatus(snap);
  }

  private async findChannelId(): Promise<string | null> {
    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'gramjs', type: ChannelType.TELEGRAM },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    return channel?.id ?? null;
  }
}
