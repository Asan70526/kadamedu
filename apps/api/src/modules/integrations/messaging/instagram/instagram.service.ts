import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChannelStatus, ChannelType } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { MessagingGateway } from '../messaging.gateway';
import { SessionsService } from '../sessions/sessions.service';
import type { MessagingService } from '../messaging.service';
import type { OutboundSendInput, OutboundSendResult } from '../messaging.types';
import {
  buildInstagramOAuthUrl,
  buildTokenExchangeUrl,
  createSignedOAuthState,
  getLegacyScopes,
  parseAndVerifyOAuthState,
  selectInstagramAsset,
  type InstagramLinkedAsset,
  type InstagramOAuthMode,
} from './instagram-oauth.util';

type MetaTokens = {
  accessToken: string;
  pageId?: string;
  igUserId?: string;
  pageName?: string;
  igUsername?: string;
  clientBusinessId?: string;
  mode?: InstagramOAuthMode;
  expiresAt?: string;
};

type GraphPage = {
  id?: string;
  name?: string;
  access_token?: string;
  instagram_business_account?: { id?: string; username?: string; name?: string } | null;
};

@Injectable()
export class InstagramService {
  private readonly logger = new Logger(InstagramService.name);
  private messaging!: MessagingService;
  /** One-time OAuth nonces (replay protection). */
  private readonly usedNonces = new Map<string, number>();

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly gateway: MessagingGateway,
  ) {}

  setMessaging(messaging: MessagingService): void {
    this.messaging = messaging;
  }

  private metaConfig() {
    const appId = this.config.get<string>('META_APP_ID', '')?.trim() || '';
    const appSecret = this.config.get<string>('META_APP_SECRET', '')?.trim() || '';
    const configId = this.config.get<string>('META_CONFIG_ID', '')?.trim() || '';
    const redirectUri =
      this.config.get<string>('META_REDIRECT_URI', '')?.trim() ||
      `${this.config.get<string>('API_PUBLIC_URL', 'https://api.kadamedu.site')}/api/v1/messaging/instagram/callback`;
    const verifyToken = this.config.get<string>('META_WEBHOOK_VERIFY_TOKEN', '')?.trim() || '';
    const forceLegacy =
      (this.config.get<string>('META_OAUTH_LEGACY', '')?.trim() || '').toLowerCase() === 'true';
    const mode: InstagramOAuthMode = !forceLegacy && configId ? 'unified' : 'legacy';
    return { appId, appSecret, configId, redirectUri, verifyToken, mode };
  }

  private stateSecret(): string {
    const { appSecret } = this.metaConfig();
    const encryptionKey = this.config.get<string>('ENCRYPTION_KEY', '')?.trim() || '';
    const jwtSecret = this.config.get<string>('JWT_ACCESS_SECRET', '')?.trim() || '';
    const secret = encryptionKey || jwtSecret || appSecret;
    if (!secret) {
      throw new ServiceUnavailableException(
        'Нужен ENCRYPTION_KEY / JWT_ACCESS_SECRET / META_APP_SECRET для подписи OAuth state.',
      );
    }
    return secret;
  }

  isConfigured(): boolean {
    const { appId, appSecret, configId, mode } = this.metaConfig();
    if (!appId || !appSecret) return false;
    if (mode === 'unified' && !configId) return false;
    return true;
  }

  async restore(): Promise<void> {
    const channel = await this.prisma.channel.findFirst({
      where: {
        provider: 'meta',
        type: ChannelType.INSTAGRAM,
        isActive: true,
        status: ChannelStatus.CONNECTED,
      },
    });
    if (!channel) return;
    const tokens = await this.sessions.readEncryptedJson<MetaTokens>('meta', channel.id, 'tokens');
    if (!tokens?.accessToken) {
      await this.prisma.channel.update({
        where: { id: channel.id },
        data: { status: ChannelStatus.DISCONNECTED, statusMessage: 'token_missing' },
      });
    }
  }

  async statusSnapshot() {
    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'meta', type: ChannelType.INSTAGRAM },
      orderBy: { updatedAt: 'desc' },
    });
    const configured = this.isConfigured();
    const { mode, configId } = this.metaConfig();
    const ready = channel?.status === ChannelStatus.CONNECTED;
    return {
      type: 'INSTAGRAM' as const,
      provider: 'meta' as const,
      state: (channel?.status ?? ChannelStatus.DISCONNECTED) as
        | 'DISCONNECTED'
        | 'CONNECTING'
        | 'CONNECTED'
        | 'ERROR',
      statusMessage: channel?.statusMessage ?? null,
      accountLabel: channel?.accountLabel ?? null,
      channelId: channel?.id ?? null,
      qrSupported: false,
      oauthSupported: true,
      ready,
      hint: !configured
        ? mode === 'unified'
          ? 'Нужны META_APP_ID, META_APP_SECRET и META_CONFIG_ID (Unified Login).'
          : 'Нужны META_APP_ID и META_APP_SECRET. Instagram — Meta OAuth (без QR).'
        : ready
          ? null
          : mode === 'unified'
            ? `Instagram Unified Login (config ${configId.slice(0, 6)}…).`
            : 'Instagram Professional · Messaging API через Meta OAuth (legacy scopes).',
    };
  }

  getOAuthUrl(
    userId: string,
    branchId: string | null = null,
  ): { url: string; mode: InstagramOAuthMode } {
    const { appId, appSecret, configId, redirectUri, mode } = this.metaConfig();
    if (!appId || !appSecret) {
      throw new ServiceUnavailableException(
        'Задайте META_APP_ID и META_APP_SECRET в .env, затем перезапустите API.',
      );
    }
    if (mode === 'unified' && !configId) {
      throw new ServiceUnavailableException(
        'Для Unified Login задайте META_CONFIG_ID (или META_OAUTH_LEGACY=true для старого flow).',
      );
    }

    const { state } = createSignedOAuthState(userId, mode, this.stateSecret(), undefined, branchId);

    const url = buildInstagramOAuthUrl({
      appId,
      redirectUri,
      state,
      mode,
      configId: mode === 'unified' ? configId : undefined,
      scopes: mode === 'legacy' ? getLegacyScopes() : undefined,
      promptLogin: true,
    });

    return { url, mode };
  }

  async connect(
    userId: string,
    branchId: string | null = null,
  ): Promise<{ channelId: string; oauthUrl: string; mode: InstagramOAuthMode }> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Задайте META_APP_ID, META_APP_SECRET и (для Unified Login) META_CONFIG_ID.',
      );
    }

    let channel = await this.prisma.channel.findFirst({
      where: { provider: 'meta', type: ChannelType.INSTAGRAM },
      orderBy: { updatedAt: 'desc' },
    });
    if (!channel) {
      channel = await this.prisma.channel.create({
        data: {
          type: ChannelType.INSTAGRAM,
          name: 'Instagram',
          provider: 'meta',
          externalChannelId: `ig-${Date.now()}`,
          status: ChannelStatus.CONNECTING,
          statusMessage: 'oauth',
          connectedByUserId: userId,
          isActive: true,
        },
      });
    } else {
      channel = await this.prisma.channel.update({
        where: { id: channel.id },
        data: {
          status: ChannelStatus.CONNECTING,
          statusMessage: 'oauth',
          connectedByUserId: userId,
          isActive: true,
        },
      });
    }
    const { url, mode } = this.getOAuthUrl(userId, branchId);
    await this.emitStatus();
    return { channelId: channel.id, oauthUrl: url, mode };
  }

  async handleOAuthCallback(code: string, stateRaw?: string): Promise<{ ok: boolean }> {
    const { appId, appSecret, redirectUri, mode: configuredMode } = this.metaConfig();
    if (!appId || !appSecret) throw new ServiceUnavailableException('Meta App не настроен');
    if (!code?.trim()) throw new BadRequestException('missing_code');

    const state = this.consumeState(stateRaw);
    if (configuredMode === 'unified' && state.mode !== 'unified') {
      throw new UnauthorizedException('oauth_mode_mismatch');
    }

    const accessToken = await this.exchangeCodeForToken(
      code.trim(),
      appId,
      appSecret,
      redirectUri,
      state.mode,
    );
    const profile = await this.fetchTokenProfile(accessToken);
    const pages = await this.discoverInstagramPages(accessToken, profile.clientBusinessId);

    const existing = await this.prisma.channel.findFirst({
      where: { provider: 'meta', type: ChannelType.INSTAGRAM },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, externalChannelId: true },
    });

    const asset = selectInstagramAsset(pages, existing?.externalChannelId);
    if (!asset) {
      const withIg = pages.filter((p) => p.instagram_business_account?.id).length;
      const withToken = pages.filter((p) => p.access_token).length;
      const pageSummary = pages
        .map((p) => `${p.id ?? '?'}:${p.name ?? '?'}:ig=${p.instagram_business_account?.id ? '1' : '0'}`)
        .join('|');
      this.logger.warn(
        `Instagram OAuth: no usable IG Page asset pages=${pages.length} withIg=${withIg} withPageToken=${withToken} clientBusinessId=${profile.clientBusinessId ?? 'n/a'} pages=[${pageSummary}]`,
      );
      // Short machine reason for CRM redirect (avoid dumping long RU text into URL).
      throw new BadRequestException('no_ig_linked_page');
    }

    await this.persistConnectedChannel({
      userId: state.userId,
      asset,
      clientBusinessId: profile.clientBusinessId,
      mode: state.mode,
      existingChannelId: existing?.id,
    });

    await this.emitStatus();
    return { ok: true };
  }

  async disconnect(): Promise<void> {
    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'meta', type: ChannelType.INSTAGRAM },
      orderBy: { updatedAt: 'desc' },
    });
    if (!channel) return;
    await this.sessions.wipe('meta', channel.id);
    await this.prisma.channel.update({
      where: { id: channel.id },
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

  async reconnect(userId: string, branchId: string | null = null) {
    await this.disconnect();
    return this.connect(userId, branchId);
  }

  verifyWebhookChallenge(mode?: string, token?: string, challenge?: string): string | null {
    const { verifyToken } = this.metaConfig();
    if (mode === 'subscribe' && token && verifyToken && token === verifyToken && challenge) {
      return challenge;
    }
    return null;
  }

  verifySignature(rawBody: Buffer, signature?: string): boolean {
    const { appSecret } = this.metaConfig();
    if (!appSecret || !signature?.startsWith('sha256=')) return false;
    const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex');
    const provided = signature.slice('sha256='.length);
    try {
      return timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
    } catch {
      return false;
    }
  }

  async handleWebhook(body: {
    object?: string;
    entry?: Array<{
      id?: string;
      messaging?: Array<{
        sender?: { id?: string };
        recipient?: { id?: string };
        timestamp?: number;
        message?: {
          mid?: string;
          text?: string;
          attachments?: Array<{ type?: string; payload?: { url?: string } }>;
        };
      }>;
    }>;
  }): Promise<void> {
    if (!this.messaging) return;
    if (body.object !== 'instagram' && body.object !== 'page') return;

    const channel = await this.prisma.channel.findFirst({
      where: { provider: 'meta', type: ChannelType.INSTAGRAM, status: ChannelStatus.CONNECTED },
    });
    if (!channel) return;

    for (const entry of body.entry || []) {
      for (const event of entry.messaging || []) {
        const mid = event.message?.mid;
        const senderId = event.sender?.id;
        if (!mid || !senderId) continue;
        const text = event.message?.text || '';
        const attachments =
          event.message?.attachments?.map((item) => ({
            url: item.payload?.url,
            mimeType: item.type === 'image' ? 'image/jpeg' : undefined,
          })) || [];

        await this.messaging.ingestMessage({
          channelId: channel.id,
          channelType: ChannelType.INSTAGRAM,
          externalChatId: senderId,
          externalMessageId: mid,
          direction: 'INBOUND',
          text,
          type: attachments.length ? 'IMAGE' : 'TEXT',
          attachments,
          contactName: senderId,
          timestamp: event.timestamp ? new Date(event.timestamp) : new Date(),
        });
      }
    }
  }

  async send(input: OutboundSendInput): Promise<OutboundSendResult> {
    const tokens = await this.sessions.readEncryptedJson<MetaTokens>('meta', input.channelId, 'tokens');
    if (!tokens?.accessToken) {
      throw new ServiceUnavailableException('Instagram не подключён через Meta OAuth.');
    }

    const payload: Record<string, unknown> = {
      recipient: { id: input.externalChatId },
      messaging_type: 'RESPONSE',
    };
    if (input.mediaUrl) {
      payload.message = {
        attachment: {
          type: (input.mimeType || '').startsWith('image/') ? 'image' : 'file',
          payload: { url: input.mediaUrl, is_reusable: true },
        },
      };
    } else if (input.text?.trim()) {
      payload.message = { text: input.text.trim() };
    } else {
      throw new BadRequestException('Пустое сообщение');
    }

    const response = await fetch(
      `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(tokens.accessToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    if (!response.ok) {
      this.logger.warn(`Instagram send failed status=${response.status}`);
      throw new ServiceUnavailableException('Не удалось отправить в Instagram');
    }
    const json = (await response.json()) as { message_id?: string };
    if (!json.message_id) throw new ServiceUnavailableException('Instagram не вернул message_id');
    return { externalId: json.message_id };
  }

  private consumeState(stateRaw?: string) {
    try {
      const payload = parseAndVerifyOAuthState(stateRaw, this.stateSecret());
      if (!this.consumeNonce(payload.nonce)) {
        throw new UnauthorizedException('state_replay');
      }
      return payload;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      const code = error instanceof Error ? error.message : 'invalid_state';
      throw new UnauthorizedException(code);
    }
  }

  private consumeNonce(nonce: string): boolean {
    this.pruneNonces();
    // Signed state proves issuance; this map only blocks replay.
    if (this.usedNonces.has(nonce)) return false;
    this.usedNonces.set(nonce, Date.now() + 60 * 60 * 1000);
    return true;
  }

  private pruneNonces() {
    const now = Date.now();
    for (const [nonce, exp] of this.usedNonces) {
      if (exp < now) this.usedNonces.delete(nonce);
    }
  }

  private async exchangeCodeForToken(
    code: string,
    appId: string,
    appSecret: string,
    redirectUri: string,
    mode: InstagramOAuthMode,
  ): Promise<string> {
    // redirect_uri must match the OAuth dialog exactly (Meta error 100/36008 if missing).
    const tokenUrl = buildTokenExchangeUrl({
      appId,
      appSecret,
      code,
      mode,
      redirectUri,
    });
    const exchangeParamNames = this.tokenExchangeParamNames(tokenUrl);
    this.logger.log(
      `Meta token exchange start mode=${mode} params=[${exchangeParamNames.join(',')}]`,
    );

    const tokenRes = await fetch(tokenUrl);
    const rawBody = await tokenRes.text();
    let tokenJson: {
      access_token?: string;
      error?: {
        message?: string;
        type?: string;
        code?: number;
        error_subcode?: number;
        fbtrace_id?: string;
      };
    } = {};
    try {
      tokenJson = rawBody ? (JSON.parse(rawBody) as typeof tokenJson) : {};
    } catch {
      this.logger.warn(
        `Meta token exchange non-JSON body status=${tokenRes.status} bodyChars=${rawBody.length}`,
      );
      throw new BadRequestException('token_exchange_failed');
    }

    if (!tokenRes.ok) {
      this.logMetaTokenExchangeError(tokenRes.status, mode, exchangeParamNames, tokenJson.error);
      throw new BadRequestException('token_exchange_failed');
    }
    if (!tokenJson.access_token) {
      this.logMetaTokenExchangeError(tokenRes.status, mode, exchangeParamNames, tokenJson.error);
      this.logger.warn('Meta token exchange returned no access_token');
      throw new BadRequestException('token_exchange_failed');
    }

    // User tokens can be extended; SUAT is typically long-lived — keep original on failure.
    if (mode === 'unified') {
      return tokenJson.access_token;
    }
    return this.exchangeLongLived(tokenJson.access_token, appId, appSecret);
  }

  /** Parameter names only — never values (code/secret/token/uri). */
  private tokenExchangeParamNames(tokenUrl: string): string[] {
    try {
      return [...new URL(tokenUrl).searchParams.keys()].sort();
    } catch {
      return [];
    }
  }

  private logMetaTokenExchangeError(
    status: number,
    mode: InstagramOAuthMode,
    paramNames: string[],
    error:
      | {
          message?: string;
          type?: string;
          code?: number;
          error_subcode?: number;
          fbtrace_id?: string;
        }
      | undefined,
  ): void {
    // Safe fields only — never log code, client_secret, access_token, or raw URL.
    this.logger.warn(
      `Meta token exchange failed status=${status} mode=${mode} params=[${paramNames.join(',')}]` +
        ` type=${error?.type ?? 'n/a'} code=${error?.code ?? 'n/a'}` +
        ` subcode=${error?.error_subcode ?? 'n/a'} fbtrace_id=${error?.fbtrace_id ?? 'n/a'}` +
        ` message=${this.sanitizeMetaErrorMessage(error?.message)}`,
    );
  }

  private sanitizeMetaErrorMessage(message?: string): string {
    if (!message?.trim()) return 'n/a';
    // Strip anything that looks like a token/code/secret fragment.
    return message
      .replace(/EAA[A-Za-z0-9]+/g, '[REDACTED_TOKEN]')
      .replace(/AQ[A-Za-z0-9_-]{20,}/g, '[REDACTED_CODE]')
      .replace(/[0-9a-f]{32}/gi, '[REDACTED_HEX]')
      .slice(0, 300);
  }

  private async exchangeLongLived(token: string, appId: string, appSecret: string): Promise<string> {
    const url = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    url.searchParams.set('grant_type', 'fb_exchange_token');
    url.searchParams.set('client_id', appId);
    url.searchParams.set('client_secret', appSecret);
    url.searchParams.set('fb_exchange_token', token);
    const res = await fetch(url);
    if (!res.ok) return token;
    const json = (await res.json()) as { access_token?: string };
    return json.access_token || token;
  }

  private async fetchTokenProfile(accessToken: string): Promise<{
    id?: string;
    clientBusinessId?: string;
  }> {
    const url = new URL('https://graph.facebook.com/v21.0/me');
    url.searchParams.set('fields', 'id,name,client_business_id');
    url.searchParams.set('access_token', accessToken);
    const res = await fetch(url);
    if (!res.ok) return {};
    const json = (await res.json()) as { id?: string; client_business_id?: string };
    return { id: json.id, clientBusinessId: json.client_business_id };
  }

  /**
   * Discover Facebook Pages that have an Instagram Business Account.
   * 1) GET /me/accounts (user / assigned system-user pages)
   * 2) If empty and Login for Business returned client_business_id:
   *    GET /{business-id}/owned_pages and /{business-id}/client_pages (documented Business edges)
   * Then ensure each candidate has a Page access_token (required for /me/messages).
   */
  private async discoverInstagramPages(
    accessToken: string,
    clientBusinessId?: string,
  ): Promise<GraphPage[]> {
    const pageFields = 'id,name,access_token,instagram_business_account{id,username,name}';
    const merged = new Map<string, GraphPage>();

    const fromAccounts = await this.graphListPages('me/accounts', accessToken, pageFields);
    for (const page of fromAccounts) {
      if (page.id) merged.set(page.id, page);
    }
    this.logger.log(`Instagram OAuth: /me/accounts pages=${fromAccounts.length}`);

    // Login for Business / SUAT: also query Business Manager page edges (documented).
    if (clientBusinessId) {
      const owned = await this.graphListPages(
        `${clientBusinessId}/owned_pages`,
        accessToken,
        pageFields,
      );
      const client = await this.graphListPages(
        `${clientBusinessId}/client_pages`,
        accessToken,
        pageFields,
      );
      for (const page of [...owned, ...client]) {
        if (!page.id) continue;
        merged.set(page.id, { ...merged.get(page.id), ...page });
      }
      this.logger.log(
        `Instagram OAuth: business pages owned=${owned.length} client=${client.length} businessId=${clientBusinessId}`,
      );
    }

    const pages = [...merged.values()];
    const enriched = await this.ensurePageAccessTokens(pages, accessToken);
    if (!selectInstagramAsset(enriched)) {
      await this.logTokenGrantHints(accessToken);
    }
    return enriched;
  }

  /** Log granted scopes via debug_token — never logs the user/system token itself. */
  private async logTokenGrantHints(userOrSystemToken: string): Promise<void> {
    const { appId, appSecret } = this.metaConfig();
    if (!appId || !appSecret) return;
    try {
      const url = new URL('https://graph.facebook.com/v21.0/debug_token');
      url.searchParams.set('input_token', userOrSystemToken);
      url.searchParams.set('access_token', `${appId}|${appSecret}`);
      const res = await fetch(url);
      if (!res.ok) {
        this.logger.warn(`Meta debug_token failed status=${res.status}`);
        return;
      }
      const json = (await res.json()) as {
        data?: {
          type?: string;
          is_valid?: boolean;
          scopes?: string[];
          granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
        };
      };
      const data = json.data;
      const scopes = (data?.scopes || []).join(',');
      const granular = (data?.granular_scopes || [])
        .map((g) => `${g.scope ?? '?'}[targets=${(g.target_ids || []).length}]`)
        .join(';');
      this.logger.warn(
        `Instagram OAuth token hints type=${data?.type ?? 'n/a'} valid=${data?.is_valid ?? 'n/a'} scopes=[${scopes}] granular=[${granular}]`,
      );
    } catch (error) {
      this.logger.warn(`Meta debug_token error: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  }

  private async graphListPages(
    path: string,
    accessToken: string,
    fields: string,
  ): Promise<GraphPage[]> {
    const url = new URL(`https://graph.facebook.com/v21.0/${path}`);
    url.searchParams.set('fields', fields);
    url.searchParams.set('access_token', accessToken);
    const res = await fetch(url);
    const raw = await res.text();
    let json: {
      data?: GraphPage[];
      error?: { type?: string; code?: number; message?: string; error_subcode?: number };
    } = {};
    try {
      json = raw ? (JSON.parse(raw) as typeof json) : {};
    } catch {
      this.logger.warn(`Meta /${path} non-JSON status=${res.status}`);
      return [];
    }
    if (!res.ok) {
      const err = json.error;
      this.logger.warn(
        `Meta /${path} failed status=${res.status} type=${err?.type ?? 'n/a'} code=${err?.code ?? 'n/a'} subcode=${err?.error_subcode ?? 'n/a'} message=${this.sanitizeMetaErrorMessage(err?.message)}`,
      );
      return [];
    }
    return json.data || [];
  }

  /**
   * Fill missing Page access_token / instagram_business_account.
   * Business Manager Page roles often omit IG on /me/accounts until the Page node
   * is read with the Page token (or ads_read / business_management on the user token).
   */
  private async ensurePageAccessTokens(
    pages: GraphPage[],
    userOrSystemToken: string,
  ): Promise<GraphPage[]> {
    const out: GraphPage[] = [];
    for (const page of pages) {
      if (!page.id) continue;
      if (page.access_token && page.instagram_business_account?.id) {
        out.push(page);
        continue;
      }

      let current: GraphPage = { ...page };
      current = await this.enrichPageNode(current, userOrSystemToken);
      if (!current.instagram_business_account?.id && current.access_token) {
        current = await this.enrichPageNode(current, current.access_token);
      }
      out.push(current);
    }
    return out;
  }

  private async enrichPageNode(page: GraphPage, accessToken: string): Promise<GraphPage> {
    if (!page.id) return page;
    const url = new URL(`https://graph.facebook.com/v21.0/${page.id}`);
    url.searchParams.set(
      'fields',
      'id,name,access_token,instagram_business_account{id,username,name},connected_instagram_account{id,username,name}',
    );
    url.searchParams.set('access_token', accessToken);
    const res = await fetch(url);
    if (!res.ok) {
      this.logger.warn(`Meta page ${page.id} enrich failed status=${res.status}`);
      return page;
    }
    const enriched = (await res.json()) as GraphPage & {
      connected_instagram_account?: { id?: string; username?: string; name?: string } | null;
    };
    const ig =
      enriched.instagram_business_account?.id
        ? enriched.instagram_business_account
        : enriched.connected_instagram_account?.id
          ? enriched.connected_instagram_account
          : page.instagram_business_account;
    return {
      ...page,
      ...enriched,
      instagram_business_account: ig ?? null,
    };
  }

  private async persistConnectedChannel(input: {
    userId: string;
    asset: InstagramLinkedAsset;
    clientBusinessId?: string;
    mode: InstagramOAuthMode;
    existingChannelId?: string;
  }) {
    const label =
      input.asset.igUsername
        ? `@${input.asset.igUsername}`
        : input.asset.igName || input.asset.pageName || 'Instagram';

    const data = {
      status: ChannelStatus.CONNECTED,
      statusMessage: 'connected',
      accountLabel: label,
      externalChannelId: input.asset.igUserId,
      connectedByUserId: input.userId,
      isActive: true,
      credentialsEncrypted: this.sessions.encrypt(
        JSON.stringify({
          pageId: input.asset.pageId,
          igUserId: input.asset.igUserId,
          clientBusinessId: input.clientBusinessId,
          mode: input.mode,
        }),
      ),
    };

    const channel = input.existingChannelId
      ? await this.prisma.channel.update({ where: { id: input.existingChannelId }, data })
      : await this.prisma.channel.create({
          data: {
            type: ChannelType.INSTAGRAM,
            name: 'Instagram',
            provider: 'meta',
            ...data,
          },
        });

    const tokens: MetaTokens = {
      // Page access token is required for Instagram Messaging API (/me/messages).
      accessToken: input.asset.pageAccessToken,
      pageId: input.asset.pageId,
      igUserId: input.asset.igUserId,
      pageName: input.asset.pageName,
      igUsername: input.asset.igUsername,
      clientBusinessId: input.clientBusinessId,
      mode: input.mode,
    };
    await this.sessions.writeEncryptedJson('meta', channel.id, 'tokens', tokens);
    return channel;
  }

  private async emitStatus(): Promise<void> {
    this.gateway.emitStatus(await this.statusSnapshot());
  }
}
