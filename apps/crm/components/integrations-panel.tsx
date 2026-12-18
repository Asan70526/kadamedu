'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  LoaderCircle,
  MonitorOff,
  Phone,
  PlugZap,
  RefreshCw,
  Send,
  Unplug,
  X,
} from 'lucide-react';
import { connectRealtime, type RealtimeSocket } from '@/lib/realtime';
import { InstagramBridgeBox, instagramStateLabel } from '@/components/instagram-bridge-box';
import {
  connectMessaging,
  disconnectMessaging,
  fetchMessagingStatus,
  fetchWhatsAppQr,
  reconnectMessaging,
  type MessagingChannelStatus,
  type WhatsAppBridgeState,
} from '@/lib/api';
import { launchWhatsAppCoexistenceOnboarding } from '@/lib/whatsapp-coexistence';

/**
 * WhatsApp is linked by QR through the office computer (wa-bridge). The Meta Embedded Signup
 * (Coexistence) flow is kept in the code but hidden until Meta approves the app.
 */
const WHATSAPP_COEXISTENCE_ENABLED = false;

/**
 * Instagram is connected by login and password through the office computer (ig-bridge). The Meta
 * OAuth flow is kept in the code but hidden: Meta blocked the app («API access blocked»).
 */
const INSTAGRAM_META_ENABLED = false;

const BRIDGE_OFFLINE_TEXT =
  'Компьютер с WhatsApp выключен или не в сети. Старые чаты доступны, новые сообщения придут после включения.';

type WaLink = {
  online: boolean;
  state: WhatsAppBridgeState;
  qrDataUrl: string | null;
  phone: string | null;
};

type Props = { token: string };

const META: Record<string, { label: string; icon: typeof Phone; color: string }> = {
  WHATSAPP: { label: 'WhatsApp', icon: Phone, color: 'bg-[#25d366]' },
  TELEGRAM: { label: 'Telegram', icon: Send, color: 'bg-[#2AABEE]' },
  INSTAGRAM: {
    label: 'Instagram',
    icon: Camera,
    color: 'bg-gradient-to-br from-[#f58529] via-[#dd2a7b] to-[#8134af]',
  },
};

const HELP: Record<string, string> = {
  WHATSAPP:
    'WhatsApp работает через компьютер в офисе: сообщения клиентов приходят в «Чаты», ответы уходят с вашего номера. Телефон продолжает работать как обычно.',
  TELEGRAM: 'Сообщения боту приходят в «Чаты», ответы уходят от имени бота.',
  INSTAGRAM: INSTAGRAM_META_ENABLED
    ? 'Сообщения из Direct бизнес-аккаунта приходят в «Чаты». Подключить другой аккаунт можно только через вход Meta, когда приложение Meta снова работает.'
    : 'Instagram работает через компьютер в офисе: сообщения из Direct и «Запросов» приходят в «Чаты», ответы ИИ и менеджеров уходят из вашего аккаунта. В рассылках Instagram не участвует.',
};

function stateLabel(state: MessagingChannelStatus['state']) {
  if (state === 'CONNECTED') return 'Подключён';
  if (state === 'CONNECTING') return 'Ожидание авторизации';
  if (state === 'ERROR') return 'Ошибка';
  return 'Отключён';
}

export function IntegrationsPanel({ token }: Props) {
  const [channels, setChannels] = useState<MessagingChannelStatus[]>([]);
    const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [open, setOpen] = useState<string | null>('WHATSAPP');
  const [busy, setBusy] = useState<string | null>(null);
  const [qrByType, setQrByType] = useState<Record<string, string>>({});
  /** Waiting for the QR to be scanned (after «Подключить» / «Переподключить»). */
  const [waLinking, setWaLinking] = useState(false);
  const [waLink, setWaLink] = useState<WaLink | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchMessagingStatus(token);
      setChannels(data.channels);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить интеграции');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ig = params.get('ig');
    if (ig === 'connected') setOk('Instagram подключён через Meta OAuth');
    if (ig === 'error') {
      const reason = params.get('reason') || '';
      if (reason === 'no_ig_linked_page') {
        setError(
          'Meta отдала Facebook Page без Instagram. Привяжите IG Professional к этой Page (facebook.com/pages → Instagram) и в Login for Business добавьте ads_read + pages_messaging, затем подключите снова.',
        );
      } else if (reason === 'token_exchange_failed') {
        setError('Не удалось обменять код Meta на токен. Проверьте App Secret и redirect URI.');
      } else if (reason === 'expired_state') {
        setError('Сессия OAuth истекла. Нажмите «Подключить через Meta» ещё раз.');
      } else {
        setError('Instagram OAuth не завершился. Проверьте Meta App и права.');
      }
    }
  }, []);

  useEffect(() => {
    let socket: RealtimeSocket | null = null;
    try {
      socket = connectRealtime(token);
      socket.on('messaging.qr', (payload: { type?: string; qrDataUrl?: string; qr?: string }) => {
        if (!payload?.type) return;
        setQrByType((prev) => ({
          ...prev,
          [payload.type!]: payload.qrDataUrl || payload.qr || '',
        }));
        setOpen(payload.type);
      });
      socket.on('messaging.bridge', (payload: Partial<WaLink>) => {
        if (!payload) return;
        setWaLink((prev) => ({
          online: payload.online ?? prev?.online ?? false,
          state: payload.state ?? prev?.state ?? 'DISCONNECTED',
          qrDataUrl: payload.state && payload.state !== 'QR' ? null : payload.qrDataUrl ?? prev?.qrDataUrl ?? null,
          phone: payload.phone ?? prev?.phone ?? null,
        }));
      });
      socket.on('messaging.status', (payload: MessagingChannelStatus) => {
        if (!payload?.type) return;
        setChannels((prev) => {
          const next = [...prev];
          const idx = next.findIndex((row) => row.type === payload.type);
          if (idx >= 0) next[idx] = { ...next[idx], ...payload };
          else next.push(payload);
          return next;
        });
        if (payload.state === 'CONNECTED') {
          setQrByType((prev) => {
            const copy = { ...prev };
            delete copy[payload.type];
            return copy;
          });
          setOk(`${META[payload.type]?.label || payload.type} подключён`);
        }
      });
    } catch {
      /* socket optional — REST polling still works */
    }
    const timer = window.setInterval(() => {
      void fetchMessagingStatus(token)
        .then((data) => {
          setChannels(data.channels);
        })
        .catch(() => undefined);
    }, 5000);
    return () => {
      window.clearInterval(timer);
      socket?.disconnect();
    };
  }, [token]);

  const rows = useMemo(() => {
    const order = ['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'] as const;
    return order.map(
      (type) =>
        channels.find((row) => row.type === type) ||
        ({
          type,
          provider: null,
          state: 'DISCONNECTED',
          statusMessage: null,
          accountLabel: null,
          channelId: null,
          qrSupported: false,
          oauthSupported: type === 'WHATSAPP' || type === 'INSTAGRAM',
          ready: false,
          hint: null,
        } satisfies MessagingChannelStatus),
    );
  }, [channels]);

  const connectedCount = rows.filter((r) => r.state === 'CONNECTED').length;

  // While linking WhatsApp, follow the QR closely (realtime also pushes it).
  useEffect(() => {
    if (!waLinking) return;
    let stopped = false;
    const startedAt = Date.now();
    const tick = async () => {
      try {
        const data = await fetchWhatsAppQr(token);
        if (stopped) return;
        setWaLink({ online: data.online, state: data.state, qrDataUrl: data.qrDataUrl, phone: data.phone });
        if (data.state === 'CONNECTED') {
          setWaLinking(false);
          setOk(`WhatsApp подключён${data.phone ? `: ${data.phone}` : ''}`);
          void load();
        }
      } catch {
        /* keep polling */
      }
      if (Date.now() - startedAt > 5 * 60 * 1000) setWaLinking(false);
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [waLinking, token, load]);

  async function startWhatsAppQr(mode: 'connect' | 'relogin') {
    const result = mode === 'connect'
      ? await connectMessaging(token, 'WHATSAPP')
      : await reconnectMessaging(token, 'WHATSAPP');
    setOpen('WHATSAPP');
    setWaLink((prev) => ({
      online: Boolean(result.bridgeOnline),
      state: mode === 'relogin' ? 'CONNECTING' : prev?.state ?? 'CONNECTING',
      qrDataUrl: null,
      phone: mode === 'relogin' ? null : prev?.phone ?? null,
    }));
    setWaLinking(true);
  }

  async function runWhatsAppCoexistence() {
    const result = await launchWhatsAppCoexistenceOnboarding(token);
    setOk(
      `WhatsApp Coexistence подключён${
        result.accountLabel ? `: ${result.accountLabel}` : ''
      }. Синхронизация контактов и истории запущена.`,
    );
    await load();
  }

  async function onConnect(type: MessagingChannelStatus['type']) {
    setBusy(type);
    setError('');
    setOk('');
    try {
      if (type === 'WHATSAPP') {
        if (WHATSAPP_COEXISTENCE_ENABLED) await runWhatsAppCoexistence();
        else await startWhatsAppQr('connect');
        return;
      }
      if (type === 'INSTAGRAM' && !INSTAGRAM_META_ENABLED) {
        // Login form (логин и пароль) is inside the Instagram block.
        setOpen('INSTAGRAM');
        return;
      }
      const result = await connectMessaging(token, type);
      if (result.mode === 'whatsapp_coexistence_embedded_signup') {
        await runWhatsAppCoexistence();
        return;
      }
      if (result.oauthUrl) {
        window.location.href = result.oauthUrl;
        return;
      }
      setOpen(type);
      setOk(`${META[type].label}: подключение запущено`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось начать подключение');
    } finally {
      setBusy(null);
    }
  }

  async function onReconnect(type: MessagingChannelStatus['type']) {
    setBusy(type);
    setError('');
    try {
      if (type === 'WHATSAPP') {
        if (WHATSAPP_COEXISTENCE_ENABLED) {
          await runWhatsAppCoexistence();
          return;
        }
        if (!window.confirm('Переподключить WhatsApp? Текущая привязка будет сброшена, понадобится новый QR-код.')) return;
        await startWhatsAppQr('relogin');
        return;
      }
      const result = await reconnectMessaging(token, type);
      if (result.mode === 'whatsapp_coexistence_embedded_signup') {
        await runWhatsAppCoexistence();
        return;
      }
      if (result.oauthUrl) {
        window.location.href = result.oauthUrl;
        return;
      }
      setOpen(type);
      setOk(`${META[type].label}: переподключение`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось переподключить');
    } finally {
      setBusy(null);
    }
  }

  async function onDisconnect(type: MessagingChannelStatus['type']) {
    if (
      type === 'WHATSAPP'
      && !window.confirm('Отключить WhatsApp? Компьютер выйдет из WhatsApp, для нового подключения понадобится QR-код. Старые чаты останутся.')
    ) {
      return;
    }
    if (
      type === 'INSTAGRAM'
      && !window.confirm('Отключить Instagram? Компьютер выйдет из аккаунта и удалит сессию, для нового подключения понадобятся логин и пароль. Старые чаты останутся.')
    ) {
      return;
    }
    setBusy(type);
    setError('');
    try {
      await disconnectMessaging(token, type);
      setQrByType((prev) => {
        const copy = { ...prev };
        delete copy[type];
        return copy;
      });
      if (type === 'WHATSAPP') {
        setWaLinking(false);
        setWaLink(null);
      }
      setOk(`${META[type].label} отключён`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отключить');
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
        <div className="skeleton h-8 w-48" />
        <div className="skeleton h-20" />
        <div className="skeleton h-20" />
        <div className="skeleton h-20" />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="crm-page-title">Интеграции</h1>
          <p className="crm-muted mt-1 text-[13px]">
            Мессенджеры, из которых сообщения попадают в «Чаты». Подключено {connectedCount} из 3.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="btn btn-secondary">
          <RefreshCw className="h-3.5 w-3.5" />
          Обновить
        </button>
      </div>

      {error ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          <p>{error}</p>
          <button type="button" aria-label="Скрыть" onClick={() => setError('')} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      {ok ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          <p className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {ok}
          </p>
          <button type="button" aria-label="Скрыть" onClick={() => setOk('')} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      <div className="crm-card divide-y divide-[var(--color-line)]">
        {rows.map((row) => {
          const meta = META[row.type];
          const Icon = meta.icon;
          const connected = row.state === 'CONNECTED';
          const isBusy = busy === row.type;
          const expanded = open === row.type;
          const isWa = row.type === 'WHATSAPP';
          const isIgBridge = row.type === 'INSTAGRAM' && !INSTAGRAM_META_ENABLED;
          const bridgeOffline = isWa && row.bridge
            ? !row.bridge.online
            : isIgBridge && row.igBridge
              ? !row.igBridge.online
              : false;
          const dot =
            connected && bridgeOffline
              ? 'bg-amber-500'
              : row.state === 'CONNECTED'
              ? 'bg-emerald-500'
              : row.state === 'CONNECTING'
                ? 'bg-amber-500'
                : row.state === 'ERROR'
                  ? 'bg-red-500'
                  : 'bg-ink-300';
          return (
            <div key={row.type}>
              <div className="flex items-center gap-3.5 px-4 py-3.5">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white ${meta.color}`}>
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink-900">{meta.label}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-500">
                    <span className={`status-dot ${dot}`} />
                    <span className="truncate">
                      {isWa && waLinking && !connected
                        ? 'Ожидание QR-кода'
                        : isIgBridge && row.igBridge
                          ? instagramStateLabel(row.igBridge, Boolean(row.channelId))
                          : stateLabel(row.state)}
                      {connected && row.accountLabel ? ` · ${row.accountLabel}` : ''}
                      {connected && bridgeOffline && !isIgBridge ? ' · компьютер не в сети' : ''}
                    </span>
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {connected ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onDisconnect(row.type)}
                      className="btn btn-secondary btn-sm"
                    >
                      {isBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Unplug className="h-3.5 w-3.5" />}
                      Отключить
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onConnect(row.type)}
                      className="btn btn-primary btn-sm"
                    >
                      {isBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}
                      {isIgBridge ? 'Войти' : 'Подключить'}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Подробнее"
                    onClick={() => setOpen(expanded ? null : row.type)}
                    className="btn btn-ghost btn-sm !w-8 !px-0"
                  >
                    <ChevronDown className={`h-4 w-4 transition ${expanded ? 'rotate-180' : ''}`} />
                  </button>
                </div>
              </div>

              {expanded ? (
                <div className="space-y-3 px-4 pb-4 pl-[66px] text-[13px] text-ink-600">
                  <p>{HELP[row.type]}</p>
                  {isWa && !WHATSAPP_COEXISTENCE_ENABLED ? (
                    <WhatsAppLinkBox
                      connected={connected}
                      accountLabel={row.accountLabel}
                      bridgeOnline={waLink?.online ?? row.bridge?.online ?? false}
                      linking={waLinking}
                      link={waLink}
                    />
                  ) : null}
                  {isIgBridge ? (
                    <InstagramBridgeBox token={token} connected={connected} onChanged={() => void load()} />
                  ) : null}
                  {(row.type === 'WHATSAPP' && !connected && WHATSAPP_COEXISTENCE_ENABLED)
                  || (row.type === 'INSTAGRAM' && INSTAGRAM_META_ENABLED) ? (
                    <div className="rounded-lg border border-[var(--color-line)] bg-ink-50 p-3">
                      <p className="font-medium text-ink-800">
                        Facebook пишет «Функция недоступна» или сообщения не приходят?
                      </p>
                      <p className="mt-1">
                        Это настройка приложения в Meta, а не CRM. В{' '}
                        <a
                          href="https://developers.facebook.com/apps/"
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-brand-600 underline-offset-2 hover:underline"
                        >
                          Meta for Developers
                        </a>{' '}
                        проверьте:
                      </p>
                      <ol className="mt-1.5 list-decimal space-y-0.5 pl-4">
                        <li>
                          На главной App Dashboard нет красного баннера об ограничении. Сейчас Meta отвечает на запросы
                          приложения «API access blocked» — сначала нужно снять это ограничение (выполнить требования из баннера или
                          Data Use Checkup).
                        </li>
                        <li>Приложение в режиме Live, а не Development.</li>
                        <li>Вы входите в Facebook под админом приложения или бизнеса.</li>
                        <li>Добавлен продукт Facebook Login for Business, и crm.kadamedu.site есть в «Allowed Domains for the JavaScript SDK».</li>
                        <li>Конфигурация Embedded Signup для WhatsApp создана, и её ID совпадает с META_CONFIG_ID.</li>
                        <li>Бизнес прошёл верификацию, а у приложения нет ограничений в App Dashboard.</li>
                      </ol>
                    </div>
                  ) : null}
                  {connected && !isIgBridge ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onReconnect(row.type)}
                      className="btn btn-secondary btn-sm"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Переподключить
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <p className="crm-muted text-xs">
        «Отключить» останавливает приём и отправку сообщений этого мессенджера в CRM. Сам бот или аккаунт не
        удаляется, его можно снова подключить одной кнопкой.
      </p>
    </div>
  );
}

function WhatsAppLinkBox({
  connected,
  accountLabel,
  bridgeOnline,
  linking,
  link,
}: {
  connected: boolean;
  accountLabel: string | null;
  bridgeOnline: boolean;
  linking: boolean;
  link: WaLink | null;
}) {
  if (!bridgeOnline) {
    return (
      <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
        <MonitorOff className="mt-0.5 h-4 w-4 shrink-0" />
        <p>{BRIDGE_OFFLINE_TEXT}</p>
      </div>
    );
  }

  if (connected && !linking) {
    return (
      <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        <p>
          Подключён номер <span className="font-medium">{accountLabel || link?.phone || '—'}</span>. Компьютер в сети,
          сообщения идут в «Чаты».
        </p>
      </div>
    );
  }

  if (!linking) return null;

  if (link?.state === 'QR' && link.qrDataUrl) {
    return (
      <div className="flex flex-col gap-4 rounded-lg border border-[var(--color-line)] bg-card p-4 sm:flex-row sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- data: URL from the bridge */}
        <img
          src={link.qrDataUrl}
          alt="QR-код для WhatsApp"
          width={220}
          height={220}
          className="h-[220px] w-[220px] shrink-0 rounded-md border border-[var(--color-line)] bg-white p-2"
        />
        <ol className="list-decimal space-y-1 pl-4 text-ink-700">
          <li>Откройте WhatsApp на телефоне с рабочим номером.</li>
          <li>Настройки → «Связанные устройства» → «Привязка устройства».</li>
          <li>Наведите камеру на этот код.</li>
          <li className="list-none pt-1 text-ink-500">Код обновляется сам. После сканирования здесь появится «Подключён».</li>
        </ol>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-[var(--color-line)] bg-ink-50 p-3">
      <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-brand-600" />
      <p>{link?.state === 'CONNECTING' && link.phone ? 'Подключаемся к WhatsApp…' : 'Готовлю QR-код…'}</p>
    </div>
  );
}
