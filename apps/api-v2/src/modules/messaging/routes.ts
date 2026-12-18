import { Hono, type Context } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { withSql } from '../../db/client';
import type { AppEnv } from '../../env';
import { conflict, forbidden, serviceUnavailable, unauthorized, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { encryptCredentials, type WhatsAppCloudCredentials } from './credentials';
import type { MessagingQueueBody } from './queue';
import {
  getBridgeStatus,
  getIgBridgeStatus,
  sendBridgeCommand,
  sendIgBridgeCommand,
} from '../realtime/durable-object';
import { BRIDGE_PROVIDER } from './wa-bridge';
import { IG_BRIDGE_PROVIDER, countIgSentLastHour, loadIgHourlyLimit } from './ig-bridge';
import {
  coexistenceSignupConfig,
  exchangeEmbeddedSignupCode,
  requestSmbAppDataSync,
  resolveCoexistencePhone,
  subscribeWabaWebhooks,
} from './whatsapp-coexistence';

const coexistenceCompleteSchema = z.object({
  code: z.string().trim().min(8).max(4096),
  wabaId: z.string().trim().min(1).max(64).optional(),
  phoneNumberId: z.string().trim().min(1).max(64).optional(),
  event: z.string().trim().max(120).optional(),
  redirectUri: z.string().trim().url().max(2048).optional(),
  dialogRedirectUri: z.string().trim().url().max(4096).optional(),
});

const igLoginSchema = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});
const igCodeSchema = z.object({ code: z.string().trim().min(4).max(12) });
const igSettingsSchema = z.object({ hourlyLimit: z.coerce.number().int().min(1).max(200) });

const messagingTypeSchema = z.object({
  type: z.enum(['WHATSAPP', 'TELEGRAM', 'INSTAGRAM']),
});

/** Provider that owns each messenger in API v2. */
const PROVIDER_BY_TYPE = {
  // WhatsApp runs through the office computer (wa-bridge, QR). Coexistence code is kept but unused.
  WHATSAPP: 'baileys',
  TELEGRAM: 'telegram-bot',
  // Instagram runs through the office computer (ig-bridge, login + password). The Meta OAuth
  // code is kept but hidden: Meta blocked the app («API access blocked»).
  INSTAGRAM: 'ig-bridge',
} as const;

/**
 * Turn a messenger channel back on in the CRM (after «Отключить»). The channel row is created by
 * the first webhook, so there is nothing to reactivate until a message has arrived at least once.
 */
async function reactivateChannel(
  env: Env,
  waitUntil: ReturnType<typeof getWaitUntil>,
  type: 'TELEGRAM' | 'INSTAGRAM',
) {
  const provider = PROVIDER_BY_TYPE[type];
  const rows = await withSql(env, waitUntil, (sql) => sql<{ id: string }[]>`
    UPDATE channels SET
      "isActive" = TRUE,
      status = 'CONNECTED'::"ChannelStatus",
      "statusMessage" = 'webhook_active',
      "updatedAt" = NOW()
    WHERE id = (
      SELECT id FROM channels
      WHERE type = ${type}::"ChannelType" AND provider = ${provider}
      ORDER BY "updatedAt" DESC
      LIMIT 1
    )
    RETURNING id
  `);
  if (!rows[0]) {
    throw validationError(
      type === 'TELEGRAM'
        ? 'Канал Telegram появится автоматически после первого сообщения боту. Напишите боту любое сообщение.'
        : 'Канал Instagram появится автоматически после первого входящего сообщения в Direct. Напишите аккаунту в Instagram.',
    );
  }
  return rows[0].id;
}

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

const MAX_WEBHOOK_BYTES = 1_000_000;

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index]! ^ right[index]!;
  }
  return difference === 0;
}

function constantTimeStringEqual(left: string, right: string): boolean {
  return equalBytes(new TextEncoder().encode(left), new TextEncoder().encode(right));
}

async function hmacSha256(secret: string, bytes: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
}

function hexToBytes(value: string): Uint8Array | null {
  if (!/^[a-f\d]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export async function verifyMetaSignature(
  rawBody: Uint8Array,
  signature: string | undefined,
  appSecret: string | undefined,
): Promise<boolean> {
  const match = signature?.match(/^sha256=([a-f\d]{64})$/i);
  if (!match || !appSecret?.trim()) return false;
  const provided = hexToBytes(match[1] ?? '');
  if (!provided) return false;
  const expected = await hmacSha256(appSecret.trim(), rawBody);
  return equalBytes(expected, provided);
}

function verifyWebhookChallenge(env: Env, c: Context<AppEnv>) {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');
  const expected = env.META_WEBHOOK_VERIFY_TOKEN?.trim();
  if (!expected) {
    throw serviceUnavailable('Meta webhook не настроен: задайте META_WEBHOOK_VERIFY_TOKEN.');
  }
  if (mode !== 'subscribe' || !token || !challenge || !constantTimeStringEqual(token, expected)) {
    throw forbidden('Неверный Meta webhook challenge');
  }
  return c.text(challenge, 200);
}

async function enqueueWebhook(
  c: Context<AppEnv>,
  provider: 'whatsapp' | 'telegram' | 'instagram',
  payload: unknown,
) {
  const queue = c.env.MESSAGE_WEBHOOK_QUEUE;
  if (!queue) {
    throw serviceUnavailable('Очередь webhook-событий не настроена; запрос не принят.');
  }
  try {
    await queue.send({ type: 'inbound-webhook', provider, payload } satisfies MessagingQueueBody);
  } catch {
    throw serviceUnavailable('Не удалось сохранить webhook в очереди; повторите доставку.');
  }
  return c.json({ ok: true }, 200);
}

async function parseRawJson(c: Context<AppEnv>) {
  const raw = new Uint8Array(await c.req.raw.arrayBuffer());
  if (raw.byteLength > MAX_WEBHOOK_BYTES) {
    throw serviceUnavailable('Размер webhook превышает допустимый предел.');
  }
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw validationError('Некорректный webhook payload');
  }
  return { raw, payload };
}

function migrationUnavailable(): never {
  throw serviceUnavailable(
    'Подключение QR/личных сессий в API v2 отключено. Старые Baileys/GramJS сессии не переносятся: ' +
    'настройте официальный WhatsApp Cloud API или Telegram Bot API через Worker secrets. ' +
    'Instagram OAuth и отправка сообщений пока остаются на прежнем Meta Graph API пути; webhook API v2 работает отдельно.',
  );
}

export function createMessagingRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  const challenge = (c: Context<AppEnv>) => verifyWebhookChallenge(c.env, c);
  const receiveMeta = (provider: 'whatsapp' | 'instagram') =>
    async (c: Context<AppEnv>) => {
      const appSecret = c.env.META_APP_SECRET?.trim();
      if (!appSecret) throw serviceUnavailable('Meta webhook не настроен: задайте META_APP_SECRET.');
      const { raw, payload } = await parseRawJson(c);
      if (!await verifyMetaSignature(raw, c.req.header('x-hub-signature-256'), appSecret)) {
        throw unauthorized('Неверная подпись Meta webhook');
      }
      return enqueueWebhook(c, provider, payload);
    };

  routes.get('/webhooks/whatsapp', challenge);
  routes.get('/messaging/whatsapp/webhook', challenge);
  routes.post('/webhooks/whatsapp', receiveMeta('whatsapp'));
  routes.post('/messaging/whatsapp/webhook', receiveMeta('whatsapp'));

  routes.get('/webhooks/meta/instagram', challenge);
  routes.get('/messaging/instagram/webhook', challenge);
  routes.post('/webhooks/meta/instagram', receiveMeta('instagram'));
  routes.post('/messaging/instagram/webhook', receiveMeta('instagram'));

  const receiveTelegram = async (c: Context<AppEnv>) => {
    const configuredSecret = c.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (!c.env.TELEGRAM_BOT_TOKEN?.trim() || !configuredSecret) {
      throw serviceUnavailable(
        'Telegram webhook не настроен: задайте TELEGRAM_BOT_TOKEN и TELEGRAM_WEBHOOK_SECRET.',
      );
    }
    const suppliedSecret = c.req.header('x-telegram-bot-api-secret-token');
    if (!suppliedSecret || !constantTimeStringEqual(suppliedSecret, configuredSecret)) {
      throw unauthorized('Неверный Telegram webhook secret token');
    }
    const { payload } = await parseRawJson(c);
    return enqueueWebhook(c, 'telegram', payload);
  };
  routes.post('/webhooks/telegram', receiveTelegram);
  routes.post('/messaging/telegram/webhook', receiveTelegram);

  routes.get('/messaging/status', auth, requirePermission('integrations:manage'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      // Include a request-scoped predicate so Hyperdrive query cache cannot
      // return a stale channel list after connect/disconnect.
      const cacheBust = Date.now();
      const channels = await sql<{
        id: string;
        type: string;
        name: string;
        status: string;
        statusMessage: string | null;
        accountLabel: string | null;
        provider: string;
        externalChannelId: string | null;
        isActive: boolean;
      }[]>`
        SELECT id, type::text AS type, name, status::text AS status, "statusMessage",
          "accountLabel", provider, "externalChannelId", "isActive"
        FROM channels
        WHERE provider IN ('baileys', 'telegram-bot', 'meta', 'ig-bridge')
          AND ${cacheBust}::bigint > 0
        ORDER BY "createdAt" ASC
      `;
      const whatsappChannel = channels.find(
        (row) => row.type === 'WHATSAPP' && row.provider === BRIDGE_PROVIDER && row.isActive,
      );
      const telegramChannel = channels.find(
        (row) => row.type === 'TELEGRAM' && row.provider === 'telegram-bot' && row.isActive,
      );
      const instagramChannel = channels.find(
        (row) => row.type === 'INSTAGRAM' && row.provider === IG_BRIDGE_PROVIDER && row.isActive,
      );
      const switchedOff = (type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM') =>
        channels.some((row) => row.type === type && row.provider === PROVIDER_BY_TYPE[type] && !row.isActive)
        && !channels.some((row) => row.type === type && row.provider === PROVIDER_BY_TYPE[type] && row.isActive);
      const coexistenceReady = Boolean(
        c.env.META_APP_ID?.trim() && c.env.META_APP_SECRET?.trim() && c.env.META_CONFIG_ID?.trim(),
      );
      const whatsappEnvConfigured = Boolean(
        c.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim() && c.env.WHATSAPP_PHONE_NUMBER_ID?.trim(),
      );
      const whatsappConfigured = Boolean(whatsappChannel) || whatsappEnvConfigured || coexistenceReady;
      const telegramConfigured = Boolean(
        c.env.TELEGRAM_BOT_TOKEN?.trim() && c.env.TELEGRAM_WEBHOOK_SECRET?.trim(),
      );
      const instagramWebhookConfigured = Boolean(
        c.env.META_APP_SECRET?.trim() && c.env.META_WEBHOOK_VERIFY_TOKEN?.trim(),
      );

      const statusFor = (
        type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM',
        configured: boolean,
        provider: string,
        channel: typeof whatsappChannel,
        hint: string,
        oauthSupported: boolean,
      ) => {
        const state = type === 'INSTAGRAM'
          ? configured ? channel?.status ?? 'DISCONNECTED' : 'DISCONNECTED'
          : !configured || switchedOff(type)
            ? 'DISCONNECTED'
            : channel
              ? channel.status
              : type === 'WHATSAPP' && coexistenceReady
                ? 'DISCONNECTED'
                : 'CONNECTING';
        return {
          type,
          provider,
          state,
          statusMessage: channel?.statusMessage ?? null,
          accountLabel: channel?.accountLabel ?? null,
          channelId: channel?.id ?? null,
          qrSupported: false,
          oauthSupported,
          ready: Boolean(channel?.status === 'CONNECTED'),
          hint,
        };
      };

      void whatsappConfigured;
      void instagramWebhookConfigured;
      const bridge = await getBridgeStatus(c.env);
      const igBridge = await getIgBridgeStatus(c.env);
      const instagramState = instagramChannel && igBridge.state === 'CONNECTED'
        ? 'CONNECTED'
        : igBridge.online && ['CONNECTING', 'NEED_CODE', 'NEED_APPROVAL'].includes(igBridge.state)
          ? 'CONNECTING'
          : instagramChannel && ['BLOCKED', 'SESSION_EXPIRED'].includes(igBridge.state)
            ? 'ERROR'
            : instagramChannel
              ? 'CONNECTED'
              : 'DISCONNECTED';
      const whatsappState = whatsappChannel
        ? 'CONNECTED'
        : bridge.online && (bridge.state === 'QR' || bridge.state === 'CONNECTING')
          ? 'CONNECTING'
          : 'DISCONNECTED';

      return c.json({
        channels: [
          {
            type: 'WHATSAPP',
            provider: BRIDGE_PROVIDER,
            state: whatsappState,
            statusMessage: whatsappChannel?.statusMessage ?? bridge.state,
            accountLabel: whatsappChannel?.accountLabel ?? null,
            channelId: whatsappChannel?.id ?? null,
            qrSupported: true,
            oauthSupported: false,
            ready: Boolean(whatsappChannel) && bridge.online && bridge.state === 'CONNECTED',
            hint: 'WhatsApp через компьютер в офисе: отсканируйте QR в телефоне (Связанные устройства).',
            bridge: {
              online: bridge.online,
              state: bridge.state,
              phone: bridge.phone ?? null,
              updatedAt: bridge.updatedAt,
            },
          },
          statusFor(
            'TELEGRAM',
            telegramConfigured,
            'telegram-bot',
            telegramChannel,
            telegramConfigured
              ? c.env.TELEGRAM_BOT_USERNAME
                ? `Bot API @${c.env.TELEGRAM_BOT_USERNAME.replace(/^@/, '')} подключён. Webhook: /api/v1/webhooks/telegram`
                : 'Bot API и webhook secret заданы. Личные GramJS/MTProto сессии не переносятся.'
              : 'Задайте TELEGRAM_BOT_TOKEN и TELEGRAM_WEBHOOK_SECRET в Worker secrets.',
            false,
          ),
          {
            type: 'INSTAGRAM',
            provider: IG_BRIDGE_PROVIDER,
            state: instagramState,
            statusMessage: igBridge.state,
            accountLabel: instagramChannel?.accountLabel ?? (igBridge.username ? `@${igBridge.username}` : null),
            channelId: instagramChannel?.id ?? null,
            qrSupported: false,
            oauthSupported: false,
            ready: Boolean(instagramChannel) && igBridge.online && igBridge.state === 'CONNECTED',
            hint: 'Instagram через компьютер в офисе: вход по логину и паролю аккаунта.',
            igBridge,
          },
        ],
        disclaimer:
          'WhatsApp — QR через компьютер в офисе (wa-bridge). Telegram — Bot API. Instagram — вход через компьютер в офисе (ig-bridge).',
      });
    }),
  );

  routes.get(
    '/messaging/whatsapp/embedded-signup-config',
    auth,
    requirePermission('integrations:manage'),
    (c) => c.json(coexistenceSignupConfig(c.env)),
  );

  routes.post(
    '/messaging/whatsapp/coexistence/complete',
    auth,
    requirePermission('integrations:manage'),
    async (c) => {
      const body = coexistenceCompleteSchema.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        throw validationError('Некорректные данные Coexistence onboarding', body.error.flatten());
      }
      if (body.data.event && !body.data.event.startsWith('FINISH')) {
        throw validationError('Ожидалось событие FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING');
      }

      const accessToken = await exchangeEmbeddedSignupCode(
        c.env,
        body.data.code,
        fetch,
        body.data.redirectUri,
        body.data.dialogRedirectUri,
      );
      const resolved = await resolveCoexistencePhone(c.env, accessToken, {
        wabaId: body.data.wabaId,
        phoneNumberId: body.data.phoneNumberId,
        event: body.data.event,
      });
      await subscribeWabaWebhooks(c.env, accessToken, resolved.wabaId);

      const contactsSync = await requestSmbAppDataSync(
        c.env,
        accessToken,
        resolved.phone.id,
        'smb_app_state_sync',
      );
      const historySync = await requestSmbAppDataSync(
        c.env,
        accessToken,
        resolved.phone.id,
        'history',
      );

      const credentials: WhatsAppCloudCredentials = {
        accessToken,
        phoneNumberId: resolved.phone.id,
        wabaId: resolved.wabaId,
        mode: 'coexistence',
        displayPhoneNumber: resolved.phone.displayPhoneNumber,
        verifiedName: resolved.phone.verifiedName,
      };
      const encrypted = await encryptCredentials(c.env, credentials);
      const user = c.get('authUser');
      const accountLabel =
        resolved.phone.displayPhoneNumber ||
        resolved.phone.verifiedName ||
        `WABA ${resolved.wabaId}`;

      const channelId = await withSql(c.env, getWaitUntil(c), async (sql) => {
        await sql`
          UPDATE channels SET
            "isActive" = FALSE,
            status = 'DISCONNECTED'::"ChannelStatus",
            "statusMessage" = 'replaced_by_coexistence',
            "updatedAt" = NOW()
          WHERE type = 'WHATSAPP'
            AND "isActive" = TRUE
            AND (
              provider <> 'whatsapp-cloud'
              OR "externalChannelId" IS DISTINCT FROM ${resolved.phone.id}
            )
        `;

        const existing = await sql<{ id: string }[]>`
          SELECT id FROM channels
          WHERE provider = 'whatsapp-cloud' AND "externalChannelId" = ${resolved.phone.id}
          LIMIT 1
        `;
        if (existing[0]?.id) {
          await sql`
            UPDATE channels SET
              name = 'WhatsApp Coexistence',
              type = 'WHATSAPP'::"ChannelType",
              status = 'CONNECTED'::"ChannelStatus",
              "statusMessage" = 'coexistence_connected',
              "accountLabel" = ${accountLabel},
              "credentialsEncrypted" = ${encrypted},
              "connectedByUserId" = ${user.id},
              "isActive" = TRUE,
              "updatedAt" = NOW()
            WHERE id = ${existing[0].id}
          `;
          return existing[0].id;
        }

        const id = makeId();
        await sql`
          INSERT INTO channels (
            id, type, name, provider, "externalChannelId", status, "statusMessage",
            "accountLabel", "credentialsEncrypted", "connectedByUserId", "isActive",
            "createdAt", "updatedAt"
          ) VALUES (
            ${id}, 'WHATSAPP'::"ChannelType", 'WhatsApp Coexistence', 'whatsapp-cloud',
            ${resolved.phone.id}, 'CONNECTED'::"ChannelStatus", 'coexistence_connected',
            ${accountLabel}, ${encrypted}, ${user.id}, TRUE, NOW(), NOW()
          )
        `;
        return id;
      });

      return c.json({
        ok: true,
        mode: 'coexistence',
        channelId,
        wabaId: resolved.wabaId,
        phoneNumberId: resolved.phone.id,
        accountLabel,
        isOnBizApp: resolved.phone.isOnBizApp,
        platformType: resolved.phone.platformType,
        sync: {
          contacts: contactsSync,
          history: historySync,
        },
      });
    },
  );

  const unavailable = (_c: Context<AppEnv>) => migrationUnavailable();

  routes.post('/messaging/connect', auth, requirePermission('integrations:manage'), async (c) => {
    const body = messagingTypeSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректный тип канала', body.error.flatten());
    if (body.data.type === 'WHATSAPP') {
      // Ask the office computer to start the session (it shows a QR if not linked yet).
      const { delivered } = await sendBridgeCommand(c.env, 'start');
      return c.json({ mode: 'whatsapp_bridge_qr', channelId: null, bridgeOnline: delivered });
    }
    if (body.data.type === 'INSTAGRAM') {
      // Login and password are typed in the CRM form (POST /messaging/instagram/login).
      const ig = await getIgBridgeStatus(c.env);
      return c.json({ mode: 'instagram_bridge_login', channelId: null, bridgeOnline: ig.online });
    }
    const channelId = await reactivateChannel(c.env, getWaitUntil(c), body.data.type);
    return c.json({ ok: true, channelId });
  });

  routes.post('/messaging/reconnect', auth, requirePermission('integrations:manage'), async (c) => {
    const body = messagingTypeSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректный тип канала', body.error.flatten());
    if (body.data.type === 'WHATSAPP') {
      // Forget the current link and show a fresh QR (e.g. to connect another number).
      const { delivered } = await sendBridgeCommand(c.env, 'relogin');
      return c.json({ mode: 'whatsapp_bridge_qr', channelId: null, bridgeOnline: delivered });
    }
    if (body.data.type === 'INSTAGRAM') {
      // Check the saved session again (after a block or «Я подтвердил» it resumes without a password).
      const { delivered } = await sendIgBridgeCommand(c.env, { action: 'retry' });
      return c.json({ mode: 'instagram_bridge_login', channelId: null, bridgeOnline: delivered });
    }
    const channelId = await reactivateChannel(c.env, getWaitUntil(c), body.data.type);
    return c.json({ ok: true, channelId });
  });

  routes.post('/messaging/disconnect', auth, requirePermission('integrations:manage'), async (c) => {
    const body = messagingTypeSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректный тип канала', body.error.flatten());
    const type = body.data.type;
    const provider = PROVIDER_BY_TYPE[type];
    if (type === 'WHATSAPP') {
      // Log the linked device out on the office computer (runs when it is back online if it is off).
      await sendBridgeCommand(c.env, 'logout');
    }
    if (type === 'INSTAGRAM') {
      // Log out on the office computer and delete the session there (runs when it is back online).
      await sendIgBridgeCommand(c.env, { action: 'logout' });
    }
    // The CRM stops taking this messenger's messages; the bot / account itself is untouched.
    await withSql(c.env, getWaitUntil(c), async (sql) => {
      await sql`
        UPDATE channels SET
          "isActive" = FALSE,
          status = 'DISCONNECTED'::"ChannelStatus",
          "statusMessage" = 'disconnected',
          "updatedAt" = NOW()
        WHERE type = ${type}::"ChannelType" AND provider = ${provider} AND "isActive" = TRUE
      `;
    });
    return c.json({ ok: true });
  });

  routes.get('/messaging/whatsapp/qr', auth, requirePermission('integrations:manage'), async (c) => {
    const bridge = await getBridgeStatus(c.env);
    return c.json({
      online: bridge.online,
      state: bridge.state,
      qrDataUrl: bridge.online && bridge.state === 'QR' ? bridge.qrDataUrl ?? null : null,
      phone: bridge.phone ?? null,
      updatedAt: bridge.updatedAt,
    });
  });
  // --- Instagram through the office computer (ig-bridge) ----------------------------------------

  const igOnline = async (env: Env) => {
    const status = await getIgBridgeStatus(env);
    if (!status.online) {
      throw conflict('Компьютер с Instagram-мостом выключен или не в сети. Включите его и попробуйте снова.');
    }
  };

  routes.get('/messaging/instagram/bridge', auth, requirePermission('integrations:manage'), async (c) => {
    const status = await getIgBridgeStatus(c.env);
    const stats = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const queued = await sql<{ count: number }[]>`
        SELECT count(*)::int AS count
        FROM messages m JOIN channels ch ON ch.id = m."channelId"
        WHERE ch.provider = ${IG_BRIDGE_PROVIDER} AND m.status = 'PENDING'::"MessageStatus"
          AND m.direction = 'OUTBOUND'::"MessageDirection" AND m."isInternalNote" = FALSE
          AND ${Date.now()}::bigint > 0
      `;
      return {
        hourlyLimit: await loadIgHourlyLimit(sql),
        sentLastHour: await countIgSentLastHour(sql),
        queued: queued[0]?.count ?? 0,
      };
    });
    return c.json({ ...status, ...stats });
  });

  routes.post('/messaging/instagram/login', auth, requirePermission('integrations:manage'), async (c) => {
    const body = igLoginSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Введите логин и пароль Instagram');
    await igOnline(c.env);
    // The password goes straight to the bridge over its socket and is not stored anywhere.
    const { delivered } = await sendIgBridgeCommand(c.env, {
      action: 'login',
      username: body.data.username.replace(/^@/, ''),
      password: body.data.password,
    });
    if (!delivered) throw conflict('Компьютер с Instagram-мостом не в сети. Попробуйте ещё раз.');
    return c.json({ ok: true });
  });

  routes.post('/messaging/instagram/code', auth, requirePermission('integrations:manage'), async (c) => {
    const body = igCodeSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Введите код из SMS, почты или приложения');
    await igOnline(c.env);
    const { delivered } = await sendIgBridgeCommand(c.env, { action: 'code', code: body.data.code.replace(/\s/g, '') });
    if (!delivered) throw conflict('Компьютер с Instagram-мостом не в сети. Попробуйте ещё раз.');
    return c.json({ ok: true });
  });

  routes.post('/messaging/instagram/approved', auth, requirePermission('integrations:manage'), async (c) => {
    await igOnline(c.env);
    await sendIgBridgeCommand(c.env, { action: 'approved' });
    return c.json({ ok: true });
  });

  routes.post('/messaging/instagram/retry', auth, requirePermission('integrations:manage'), async (c) => {
    await igOnline(c.env);
    await sendIgBridgeCommand(c.env, { action: 'retry' });
    return c.json({ ok: true });
  });

  routes.put('/messaging/instagram/settings', auth, requirePermission('integrations:manage'), async (c) => {
    const body = igSettingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Лимит — от 1 до 200 сообщений в час');
    await withSql(c.env, getWaitUntil(c), (sql) => sql`
      INSERT INTO ig_bridge_settings (id, "hourlyLimit", "updatedAt")
      VALUES ('default', ${body.data.hourlyLimit}, NOW())
      ON CONFLICT (id) DO UPDATE SET "hourlyLimit" = EXCLUDED."hourlyLimit", "updatedAt" = NOW()
    `);
    return c.json({ ok: true, hourlyLimit: body.data.hourlyLimit });
  });

  routes.get('/messaging/instagram/oauth-url', auth, requirePermission('integrations:manage'), unavailable);
  routes.get('/messaging/instagram/callback', migrationUnavailable);

  return routes;
}
