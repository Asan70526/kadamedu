import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ChannelStatus, ChannelType } from '@prisma/client';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  getContentType,
  isJidUser,
  isLidUser,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  proto,
  useMultiFileAuthState,
  type Contact,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import pino from 'pino';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { MessagingGateway } from '../messaging.gateway';
import { SessionsService } from '../sessions/sessions.service';
import type { MessagingService } from '../messaging.service';
import type { OutboundSendInput, OutboundSendResult } from '../messaging.types';

type SocketEntry = {
  sock: WASocket;
  channelId: string;
  qr?: string;
  qrDataUrl?: string;
  starting?: boolean;
};

type CachedContact = {
  name?: string;
  notify?: string;
  verifiedName?: string;
  phoneJid?: string;
  lid?: string;
  imgUrl?: string | null;
};

@Injectable()
export class WhatsAppService implements OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppService.name);
  private readonly sockets = new Map<string, SocketEntry>();
  /** contact cache keyed by normalized jid/lid */
  private readonly contacts = new Map<string, CachedContact>();
  private messaging!: MessagingService;
  private restoring = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly gateway: MessagingGateway,
  ) {}

  setMessaging(messaging: MessagingService): void {
    this.messaging = messaging;
  }

  async onModuleDestroy(): Promise<void> {
    for (const entry of this.sockets.values()) {
      try {
        entry.sock.end(undefined);
      } catch {
        /* ignore */
      }
    }
    this.sockets.clear();
  }

  async restore(): Promise<void> {
    if (this.restoring) return;
    this.restoring = true;
    try {
      const channels = await this.prisma.channel.findMany({
        where: {
          provider: 'baileys',
          type: ChannelType.WHATSAPP,
          isActive: true,
          status: { in: [ChannelStatus.CONNECTED, ChannelStatus.CONNECTING] },
        },
      });
      for (const channel of channels) {
        try {
          await this.startSocket(channel.id, { restore: true });
        } catch (error) {
          this.logger.warn(`WhatsApp restore failed for ${channel.id}: ${String(error)}`);
          await this.setChannelStatus(channel.id, ChannelStatus.ERROR, 'restore_failed');
        }
      }
    } finally {
      this.restoring = false;
    }
  }

  isReady(channelId?: string): boolean {
    if (channelId) {
      const entry = this.sockets.get(channelId);
      return Boolean(entry?.sock.user);
    }
    for (const entry of this.sockets.values()) {
      if (entry.sock.user) return true;
    }
    return false;
  }

  getActiveChannelId(): string | null {
    for (const [id, entry] of this.sockets) {
      if (entry.sock.user) return id;
    }
    return null;
  }

  async connect(userId: string): Promise<{ channelId: string }> {
    let channel = await this.prisma.channel.findFirst({
      where: { provider: 'baileys', type: ChannelType.WHATSAPP },
      orderBy: { updatedAt: 'desc' },
    });

    if (!channel) {
      channel = await this.prisma.channel.create({
        data: {
          type: ChannelType.WHATSAPP,
          name: 'WhatsApp',
          provider: 'baileys',
          externalChannelId: `wa-${Date.now()}`,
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

    await this.startSocket(channel.id, { forceNewQr: true });
    await this.emitStatus();
    return { channelId: channel.id };
  }

  async disconnect(channelId?: string): Promise<void> {
    const id = channelId ?? (await this.findChannelId());
    if (!id) return;

    const entry = this.sockets.get(id);
    if (entry) {
      try {
        await entry.sock.logout();
      } catch {
        try {
          entry.sock.end(undefined);
        } catch {
          /* ignore */
        }
      }
      this.sockets.delete(id);
    }

    await this.sessions.wipe('baileys', id);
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
    await this.emitStatus();
  }

  async reconnect(userId: string): Promise<{ channelId: string }> {
    const existing = await this.findChannelId();
    if (existing) {
      const entry = this.sockets.get(existing);
      if (entry) {
        try {
          entry.sock.end(undefined);
        } catch {
          /* ignore */
        }
        this.sockets.delete(existing);
      }
    }
    return this.connect(userId);
  }

  async send(input: OutboundSendInput): Promise<OutboundSendResult> {
    const entry = this.sockets.get(input.channelId);
    if (!entry?.sock.user) {
      throw new ServiceUnavailableException('WhatsApp не подключён. Отсканируйте QR в «Интеграции».');
    }

    const jid = this.toJid(input.externalChatId);
    let result: proto.WebMessageInfo | undefined;

    if (input.mediaUrl) {
      const buffer = await this.fetchBuffer(input.mediaUrl);
      const mime = input.mimeType || 'application/octet-stream';
      if (mime.startsWith('image/')) {
        result = await entry.sock.sendMessage(jid, {
          image: buffer,
          caption: input.text || undefined,
          mimetype: mime,
        });
      } else if (mime.startsWith('video/')) {
        result = await entry.sock.sendMessage(jid, {
          video: buffer,
          caption: input.text || undefined,
          mimetype: mime,
        });
      } else if (mime.startsWith('audio/')) {
        result = await entry.sock.sendMessage(jid, {
          audio: buffer,
          mimetype: mime,
          ptt: true,
        });
      } else {
        result = await entry.sock.sendMessage(jid, {
          document: buffer,
          mimetype: mime,
          fileName: input.fileName || 'file',
          caption: input.text || undefined,
        });
      }
    } else if (input.text?.trim()) {
      result = await entry.sock.sendMessage(jid, { text: input.text.trim() });
    } else {
      throw new BadRequestException('Пустое сообщение');
    }

    const externalId = result?.key?.id;
    if (!externalId) throw new ServiceUnavailableException('WhatsApp не вернул id сообщения');
    // Mark before return so messages.upsert(fromMe) echo does not create a duplicate row.
    this.messaging?.markOutboundEcho(input.channelId, externalId);
    return { externalId };
  }

  async statusSnapshot() {
    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'baileys', type: ChannelType.WHATSAPP },
      orderBy: { updatedAt: 'desc' },
    });
    const entry = channel ? this.sockets.get(channel.id) : undefined;
    const ready = Boolean(entry?.sock.user);
    return {
      type: 'WHATSAPP' as const,
      provider: 'baileys' as const,
      state: (channel?.status ?? ChannelStatus.DISCONNECTED) as
        | 'DISCONNECTED'
        | 'CONNECTING'
        | 'CONNECTED'
        | 'ERROR',
      statusMessage: channel?.statusMessage ?? null,
      accountLabel: channel?.accountLabel ?? (entry?.sock.user?.id ? jidNormalizedUser(entry.sock.user.id) : null),
      channelId: channel?.id ?? null,
      qrSupported: true,
      oauthSupported: false,
      ready,
      hint: ready
        ? null
        : 'Отсканируйте свежий QR сразу после появления. Если телефон пишет «не удалось связать» — нажмите «Переподключить» и сканируйте новый код в течение ~40 сек.',
      qr: entry?.qr ?? null,
      qrDataUrl: entry?.qrDataUrl ?? null,
    };
  }

  private async startSocket(
    channelId: string,
    opts: { restore?: boolean; forceNewQr?: boolean } = {},
  ): Promise<void> {
    const existing = this.sockets.get(channelId);
    if (existing?.starting) {
      this.logger.warn(`WhatsApp start already in progress for ${channelId}`);
      return;
    }
    if (existing) {
      try {
        existing.sock.end(undefined);
      } catch {
        /* ignore */
      }
      this.sockets.delete(channelId);
    }

    const authDir = join(this.sessions.sessionDir('baileys', channelId), 'auth');
    if (opts.forceNewQr) {
      await fs.rm(authDir, { recursive: true, force: true });
      await this.sessions.wipe('baileys', channelId);
    } else {
      await this.hydrateAuthDir(channelId, authDir);
    }
    await fs.mkdir(authDir, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();
    const baileysLogger = pino({ level: 'warn' });

    // WhatsApp rejects custom browser names ("Couldn't link device"). Use stock Ubuntu/Chrome.
    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, baileysLogger),
      },
      logger: baileysLogger,
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      browser: Browsers.ubuntu('Chrome'),
      connectTimeoutMs: 60_000,
      defaultQueryTimeoutMs: 60_000,
      keepAliveIntervalMs: 15_000,
      getMessage: async () => undefined,
    });

    this.sockets.set(channelId, { sock, channelId, starting: true });

    sock.ev.on('creds.update', async () => {
      await saveCreds();
      await this.persistAuth(channelId, authDir);
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        const qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320, errorCorrectionLevel: 'M' });
        const entry = this.sockets.get(channelId);
        if (entry) {
          entry.qr = qr;
          entry.qrDataUrl = qrDataUrl;
          entry.starting = false;
        }
        await this.setChannelStatus(channelId, ChannelStatus.CONNECTING, 'qr');
        this.gateway.emitQr({
          type: 'WHATSAPP',
          qr,
          qrDataUrl,
          expiresAt: new Date(Date.now() + 45_000).toISOString(),
        });
        await this.emitStatus();
        this.logger.log(`WhatsApp QR refreshed channel=${channelId}`);
      }

      if (connection === 'open') {
        const entry = this.sockets.get(channelId);
        if (entry) {
          entry.qr = undefined;
          entry.qrDataUrl = undefined;
          entry.starting = false;
        }
        const label = sock.user?.id ? jidNormalizedUser(sock.user.id).replace(/@.*/, '') : null;
        await this.prisma.channel.update({
          where: { id: channelId },
          data: {
            status: ChannelStatus.CONNECTED,
            statusMessage: 'connected',
            accountLabel: label ? `+${label}` : null,
            externalChannelId: sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined,
            isActive: true,
          },
        });
        await this.persistAuth(channelId, authDir);
        await this.emitStatus();
        this.logger.log(`WhatsApp connected channel=${channelId} account=${label ?? '?'}`);
      }

      if (connection === 'close') {
        const boom = lastDisconnect?.error as Boom | undefined;
        const code = boom?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        const restartRequired = code === DisconnectReason.restartRequired;
        this.logger.warn(
          `WhatsApp closed channel=${channelId} code=${code ?? '?'} msg=${boom?.message ?? 'n/a'}`,
        );
        this.sockets.delete(channelId);

        if (loggedOut || code === 401 || code === 403) {
          await this.sessions.wipe('baileys', channelId);
          await fs.rm(authDir, { recursive: true, force: true }).catch(() => undefined);
          await this.setChannelStatus(
            channelId,
            ChannelStatus.DISCONNECTED,
            loggedOut ? 'logged_out' : 'link_rejected',
          );
          await this.emitStatus();
          return;
        }

        // QR expired / refs exhausted — mint a fresh QR automatically.
        const qrExpired =
          code === 408 ||
          /QR refs attempts ended/i.test(boom?.message ?? '') ||
          code === DisconnectReason.timedOut;

        if (qrExpired) {
          await this.setChannelStatus(channelId, ChannelStatus.CONNECTING, 'qr_refresh');
          await this.emitStatus();
          setTimeout(() => {
            void this.startSocket(channelId, { forceNewQr: true }).catch((error) => {
              this.logger.warn(`WhatsApp QR refresh failed: ${String(error)}`);
            });
          }, 1500);
          return;
        }

        // During pairing keep session; auto-reconnect on restartRequired / transient drops.
        if (!opts.forceNewQr || restartRequired) {
          await this.setChannelStatus(channelId, ChannelStatus.CONNECTING, 'reconnecting');
          await this.emitStatus();
          setTimeout(() => {
            void this.startSocket(channelId, { restore: true }).catch((error) => {
              this.logger.warn(`WhatsApp reconnect failed: ${String(error)}`);
            });
          }, 3000);
          return;
        }

        await this.setChannelStatus(channelId, ChannelStatus.ERROR, `closed_${code ?? 'unknown'}`);
        await this.emitStatus();
      }
    });

    sock.ev.on('contacts.upsert', (list) => {
      for (const contact of list) this.cacheContact(contact);
      void this.persistContactCache(channelId);
    });
    sock.ev.on('contacts.update', (list) => {
      for (const contact of list) this.cacheContact(contact as Contact);
      void this.persistContactCache(channelId);
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify' && type !== 'append') return;
      for (const message of messages) {
        await this.handleIncoming(channelId, message).catch((error) => {
          this.logger.warn(`Inbound WA message failed: ${String(error)}`);
        });
      }
    });

    sock.ev.on('messages.update', async (updates) => {
      for (const update of updates) {
        const id = update.key?.id;
        if (!id || !update.update?.status) continue;
        const status = this.mapAck(update.update.status);
        if (!status) continue;
        await this.messaging?.updateMessageStatus(id, status);
      }
    });

    sock.ev.on('presence.update', (data) => {
      void this.handlePresenceUpdate(channelId, data).catch((error) => {
        this.logger.warn(`WA presence update failed: ${String(error)}`);
      });
    });

    await this.loadContactCache(channelId);
  }

  async refreshPeer(
    channelId: string,
    externalChatId: string,
  ): Promise<{ avatarUrl?: string | null; lastSeenAt?: Date | null; online?: boolean } | null> {
    const entry = this.sockets.get(channelId);
    if (!entry?.sock.user) return null;
    const jid = jidNormalizedUser(externalChatId);
    let avatarUrl: string | null = null;
    try {
      avatarUrl = (await entry.sock.profilePictureUrl(jid, 'preview')) || null;
      if (avatarUrl) this.cacheContact({ id: jid, imgUrl: avatarUrl });
    } catch {
      avatarUrl = null;
    }
    try {
      await entry.sock.presenceSubscribe(jid);
    } catch {
      /* optional */
    }
    return { avatarUrl, online: undefined, lastSeenAt: undefined };
  }

  private async handlePresenceUpdate(
    channelId: string,
    data: {
      id: string;
      presences: {
        [participant: string]: { lastKnownPresence?: string | null; lastSeen?: number | null } | undefined;
      };
    },
  ): Promise<void> {
    if (!this.messaging) return;
    const chatJid = jidNormalizedUser(data.id);
    const presence =
      data.presences[chatJid] ||
      data.presences[data.id] ||
      Object.values(data.presences)[0];
    if (!presence) return;

    const lastKnown = String(presence.lastKnownPresence || '');
    const online = lastKnown === 'available' || lastKnown === 'composing' || lastKnown === 'recording';
    const lastSeenAt =
      typeof presence.lastSeen === 'number' && presence.lastSeen > 0
        ? new Date(presence.lastSeen * 1000)
        : online
          ? new Date()
          : undefined;

    let avatarUrl: string | null | undefined;
    const cached = this.contacts.get(chatJid);
    if (!cached?.imgUrl || cached.imgUrl === 'changed') {
      const entry = this.sockets.get(channelId);
      if (entry?.sock.user) {
        try {
          avatarUrl = (await entry.sock.profilePictureUrl(chatJid, 'preview')) || null;
          if (avatarUrl) this.cacheContact({ id: chatJid, imgUrl: avatarUrl });
        } catch {
          avatarUrl = null;
        }
      }
    } else {
      avatarUrl = cached.imgUrl;
    }

    await this.messaging.applyPresenceUpdate({
      channelId,
      externalChatId: chatJid,
      alternateChatIds: [chatJid, cached?.lid, cached?.phoneJid].filter(Boolean) as string[],
      avatarUrl,
      lastSeenAt: lastSeenAt ?? null,
      online,
    });
  }

  private cacheContact(contact: Partial<Contact> & { id?: string | null }): void {
    if (!contact.id) return;
    const id = jidNormalizedUser(contact.id);
    const phoneJid = contact.jid
      ? jidNormalizedUser(contact.jid)
      : isJidUser(id)
        ? id
        : undefined;
    const lid = contact.lid
      ? jidNormalizedUser(contact.lid)
      : isLidUser(id)
        ? id
        : undefined;

    const prev = this.contacts.get(id) || (phoneJid ? this.contacts.get(phoneJid) : undefined) || (lid ? this.contacts.get(lid) : undefined) || {};
    const next: CachedContact = {
      ...prev,
      name: contact.name || prev.name,
      notify: contact.notify || prev.notify,
      verifiedName: contact.verifiedName || prev.verifiedName,
      phoneJid: phoneJid || prev.phoneJid,
      lid: lid || prev.lid,
      imgUrl: contact.imgUrl !== undefined ? contact.imgUrl : prev.imgUrl,
    };
    this.contacts.set(id, next);
    if (phoneJid) this.contacts.set(phoneJid, next);
    if (lid) this.contacts.set(lid, next);
  }

  private async loadContactCache(channelId: string): Promise<void> {
    const rows = await this.sessions.readEncryptedJson<Record<string, CachedContact>>(
      'baileys',
      channelId,
      'contacts',
    );
    if (!rows) return;
    for (const [key, value] of Object.entries(rows)) {
      this.contacts.set(key, value);
    }
  }

  private async persistContactCache(channelId: string): Promise<void> {
    const payload: Record<string, CachedContact> = {};
    for (const [key, value] of this.contacts) payload[key] = value;
    await this.sessions.writeEncryptedJson('baileys', channelId, 'contacts', payload).catch(() => undefined);
  }

  private phoneDigitsFromJid(jid?: string | null): string | null {
    if (!jid || isLidUser(jid)) return null;
    const digits = jid.replace(/@.*/, '').split(':')[0]?.replace(/\D/g, '') || '';
    // Real mobiles are typically 10–13 digits; LID ids are longer opaque numbers.
    if (digits.length < 10 || digits.length > 13) return null;
    return digits;
  }

  private pickContactName(parts: Array<string | null | undefined>): string | undefined {
    for (const part of parts) {
      const value = part?.trim();
      if (!value) continue;
      if (value.length < 2) continue;
      return value;
    }
    return undefined;
  }

  private async resolvePeer(
    sock: WASocket,
    message: WAMessage,
  ): Promise<{
    chatId: string;
    alternateIds: string[];
    phone?: string;
    name?: string;
    avatarUrl?: string | null;
  }> {
    const remoteJid = message.key.remoteJid!;
    const remote = jidNormalizedUser(remoteJid);
    const senderPn = message.key.senderPn ? jidNormalizedUser(message.key.senderPn) : null;
    const cached = this.contacts.get(remote) || (senderPn ? this.contacts.get(senderPn) : undefined);

    let phoneJid =
      senderPn ||
      cached?.phoneJid ||
      (isJidUser(remote) ? remote : null);

    if (!phoneJid && isLidUser(remote)) {
      try {
        const mapping = await (sock as WASocket & {
          signalRepository?: { lidMapping?: { getPNForLID?: (lid: string) => Promise<string | null> } };
        }).signalRepository?.lidMapping?.getPNForLID?.(remote);
        if (mapping) phoneJid = jidNormalizedUser(mapping);
      } catch {
        /* optional on 6.x */
      }
    }

    if (phoneJid && isLidUser(remote)) {
      this.cacheContact({ id: remote, jid: phoneJid, lid: remote, notify: message.pushName || undefined });
    }

    const phone = this.phoneDigitsFromJid(phoneJid) || undefined;
    const name = this.pickContactName([
      cached?.name,
      cached?.verifiedName,
      cached?.notify,
      message.pushName,
      phone ? `+${phone}` : undefined,
    ]);

    const chatId = phoneJid || remote;
    const alternateIds = [...new Set([remote, phoneJid, cached?.lid, cached?.phoneJid].filter(Boolean) as string[])];

    let avatarUrl: string | null = cached?.imgUrl === 'changed' ? null : (cached?.imgUrl ?? null);
    if (!avatarUrl) {
      try {
        avatarUrl = (await sock.profilePictureUrl(chatId, 'preview')) || null;
        this.cacheContact({ id: chatId, imgUrl: avatarUrl });
      } catch {
        avatarUrl = null;
      }
    }

    return { chatId, alternateIds, phone, name, avatarUrl };
  }

  private async handleIncoming(channelId: string, message: WAMessage): Promise<void> {
    if (!this.messaging) return;
    if (!message.message || message.key.fromMe === undefined) return;
    const remoteJid = message.key.remoteJid;
    if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us')) return;

    const externalId = message.key.id;
    if (!externalId) return;

    const entry = this.sockets.get(channelId);
    if (!entry) return;

    const contentType = getContentType(message.message);
    let text =
      message.message.conversation ||
      message.message.extendedTextMessage?.text ||
      message.message.imageMessage?.caption ||
      message.message.documentMessage?.caption ||
      '';

    let msgType: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO' = 'TEXT';
    const attachments: Array<{ mimeType?: string; fileName?: string }> = [];

    if (contentType === 'imageMessage') {
      msgType = 'IMAGE';
      attachments.push({ mimeType: message.message.imageMessage?.mimetype || 'image/jpeg' });
    } else if (contentType === 'documentMessage') {
      msgType = 'DOCUMENT';
      attachments.push({
        mimeType: message.message.documentMessage?.mimetype || 'application/octet-stream',
        fileName: message.message.documentMessage?.fileName || 'document',
      });
    } else if (contentType === 'audioMessage') {
      msgType = 'AUDIO';
    } else if (contentType === 'videoMessage') {
      msgType = 'VIDEO';
    }

    if (!text && attachments.length === 0 && msgType === 'TEXT') {
      text = contentType ? `[${contentType}]` : '';
    }

    if (attachments.length && message.message) {
      try {
        await downloadMediaMessage(message, 'buffer', {});
      } catch {
        /* media optional */
      }
    }

    const peer = await this.resolvePeer(entry.sock, message);
    void this.persistContactCache(channelId);

    await this.messaging.ingestMessage({
      channelId,
      channelType: ChannelType.WHATSAPP,
      externalChatId: peer.chatId,
      alternateChatIds: peer.alternateIds,
      externalMessageId: externalId,
      direction: message.key.fromMe ? 'OUTBOUND' : 'INBOUND',
      text,
      type: msgType,
      attachments,
      contactName: peer.name,
      contactPhone: peer.phone,
      contactAvatarUrl: peer.avatarUrl,
      timestamp: message.messageTimestamp
        ? new Date(Number(message.messageTimestamp) * 1000)
        : new Date(),
    });
  }

  private mapAck(status: proto.WebMessageInfo.Status | number | null | undefined) {
    if (status == null) return null;
    const value = Number(status);
    if (value >= 4) return 'READ' as const;
    if (value >= 3) return 'DELIVERED' as const;
    if (value >= 2) return 'SENT' as const;
    return null;
  }

  private async hydrateAuthDir(channelId: string, authDir: string): Promise<void> {
    const blob = await this.sessions.readEncryptedJson<{ files: Record<string, string> }>(
      'baileys',
      channelId,
      'auth-bundle',
    );
    if (!blob?.files) return;
    await fs.mkdir(authDir, { recursive: true });
    for (const [name, content] of Object.entries(blob.files)) {
      await fs.writeFile(join(authDir, name), content, 'utf8');
    }
  }

  private async persistAuth(channelId: string, authDir: string): Promise<void> {
    try {
      const names = await fs.readdir(authDir);
      const files: Record<string, string> = {};
      for (const name of names) {
        if (!name.endsWith('.json')) continue;
        files[name] = await fs.readFile(join(authDir, name), 'utf8');
      }
      await this.sessions.writeEncryptedJson('baileys', channelId, 'auth-bundle', { files });
      const creds = files['creds.json'];
      if (creds) {
        await this.prisma.channel.update({
          where: { id: channelId },
          data: { credentialsEncrypted: this.sessions.encrypt(creds) },
        });
      }
    } catch (error) {
      this.logger.warn(`Failed to persist WA auth: ${String(error)}`);
    }
  }

  private async setChannelStatus(channelId: string, status: ChannelStatus, statusMessage: string) {
    await this.prisma.channel.update({
      where: { id: channelId },
      data: { status, statusMessage },
    });
  }

  private async emitStatus(): Promise<void> {
    const snap = await this.statusSnapshot();
    this.gateway.emitStatus({
      type: snap.type,
      provider: snap.provider,
      state: snap.state,
      statusMessage: snap.statusMessage,
      accountLabel: snap.accountLabel,
      channelId: snap.channelId,
      qrSupported: snap.qrSupported,
      oauthSupported: snap.oauthSupported,
      ready: snap.ready,
      hint: snap.hint,
    });
  }

  private async findChannelId(): Promise<string | null> {
    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'baileys', type: ChannelType.WHATSAPP },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    return channel?.id ?? null;
  }

  private toJid(externalChatId: string): string {
    if (externalChatId.includes('@')) return jidNormalizedUser(externalChatId);
    const digits = externalChatId.replace(/\D/g, '');
    return jidNormalizedUser(`${digits}@s.whatsapp.net`);
  }

  private async fetchBuffer(url: string): Promise<Buffer> {
    const response = await fetch(url);
    if (!response.ok) throw new BadRequestException('Не удалось загрузить вложение');
    return Buffer.from(await response.arrayBuffer());
  }
}
