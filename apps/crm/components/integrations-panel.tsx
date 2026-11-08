'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  ChevronDown,
  KeyRound,
  LoaderCircle,
  Phone,
  PlugZap,
  RefreshCw,
  Send,
  Unplug,
} from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import {
  connectMessaging,
  disconnectMessaging,
  fetchMessagingStatus,
  fetchWhatsAppQr,
  getWsUrl,
  reconnectMessaging,
  type MessagingChannelStatus,
} from '@/lib/api';

type Props = { token: string };

const META: Record<
  string,
  { label: string; icon: typeof Phone; color: string; glow: string; soft: string }
> = {
  WHATSAPP: {
    label: 'WhatsApp',
    icon: Phone,
    color: 'bg-[#25d366]',
    glow: 'shadow-[0_8px_24px_rgba(37,211,102,0.28)]',
    soft: 'bg-[#25d366]/15 text-[#128c7e] dark:text-[#25d366]',
  },
  TELEGRAM: {
    label: 'Telegram',
    icon: Send,
    color: 'bg-[#2AABEE]',
    glow: 'shadow-[0_8px_24px_rgba(42,171,238,0.28)]',
    soft: 'bg-[#2AABEE]/15 text-[#1d91cb] dark:text-[#2AABEE]',
  },
  INSTAGRAM: {
    label: 'Instagram',
    icon: Camera,
    color: 'bg-gradient-to-br from-[#f58529] via-[#dd2a7b] to-[#8134af]',
    glow: 'shadow-[0_8px_24px_rgba(221,42,123,0.28)]',
    soft: 'bg-[#dd2a7b]/15 text-[#c13584] dark:text-[#f77737]',
  },
};

function stateLabel(state: MessagingChannelStatus['state']) {
  if (state === 'CONNECTED') return 'Подключён';
  if (state === 'CONNECTING') return 'Ожидание авторизации';
  if (state === 'ERROR') return 'Ошибка';
  return 'Отключён';
}

export function IntegrationsPanel({ token }: Props) {
  const [channels, setChannels] = useState<MessagingChannelStatus[]>([]);
  const [disclaimer, setDisclaimer] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [open, setOpen] = useState<string | null>('WHATSAPP');
  const [busy, setBusy] = useState<string | null>(null);
  const [qrByType, setQrByType] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchMessagingStatus(token);
      setChannels(data.channels);
      setDisclaimer(data.disclaimer);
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
          'Meta не вернула Facebook Page с Instagram Business Account. В Login for Business выберите Page+IG, привяжите IG Professional к Page в Business Suite.',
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
    let socket: Socket | null = null;
    try {
      socket = io(`${getWsUrl()}/realtime`, {
        auth: { token },
        transports: ['websocket', 'polling'],
      });
      socket.on('messaging.qr', (payload: { type?: string; qrDataUrl?: string; qr?: string }) => {
        if (!payload?.type) return;
        setQrByType((prev) => ({
          ...prev,
          [payload.type!]: payload.qrDataUrl || payload.qr || '',
        }));
        setOpen(payload.type);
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
      void Promise.all([fetchMessagingStatus(token), fetchWhatsAppQr(token).catch(() => null)])
        .then(([data, qrRow]) => {
          setChannels(data.channels);
          setDisclaimer(data.disclaimer);
          const fromStatus = data.channels.find((c) => c.type === 'WHATSAPP')?.qrDataUrl;
          const url = qrRow?.qrDataUrl || fromStatus;
          if (url) setQrByType((prev) => ({ ...prev, WHATSAPP: url }));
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
          qrSupported: type !== 'INSTAGRAM',
          oauthSupported: type === 'INSTAGRAM',
          ready: false,
          hint: null,
        } satisfies MessagingChannelStatus),
    );
  }, [channels]);

  const connectedCount = rows.filter((r) => r.state === 'CONNECTED').length;

  async function onConnect(type: MessagingChannelStatus['type']) {
    setBusy(type);
    setError('');
    setOk('');
    try {
      const result = await connectMessaging(token, type);
      if (result.oauthUrl) {
        window.location.href = result.oauthUrl;
        return;
      }
      setOpen(type);
      setOk(`${META[type].label}: ожидаем сканирование QR`);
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
      const result = await reconnectMessaging(token, type);
      if (result.oauthUrl) {
        window.location.href = result.oauthUrl;
        return;
      }
      setOpen(type);
      setOk(`${META[type].label}: новый QR`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось переподключить');
    } finally {
      setBusy(null);
    }
  }

  async function onDisconnect(type: MessagingChannelStatus['type']) {
    setBusy(type);
    setError('');
    try {
      await disconnectMessaging(token, type);
      setQrByType((prev) => {
        const copy = { ...prev };
        delete copy[type];
        return copy;
      });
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
      <div className="flex h-full items-center justify-center gap-2 text-sm text-[#8696a0]">
        <LoaderCircle className="h-4 w-4 animate-spin" /> Загрузка интеграций…
      </div>
    );
  }

  return (
    <div className="relative mx-auto flex h-full max-w-3xl flex-col gap-4 overflow-auto p-4 md:p-6">
      <div className="wa-wallpaper pointer-events-none absolute inset-0 opacity-40 dark:opacity-70" />

      <div className="wa-shell relative z-10 overflow-hidden">
        <div className="wa-panel-soft flex flex-wrap items-start justify-between gap-3 border-b border-[#d1d7db] px-5 py-4 dark:border-[#222d34]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#00a884]">Мессенджеры</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#111b21] dark:text-[#e9edef]">
              Интеграции
            </h1>
            <p className="mt-1 text-sm text-[#667781] dark:text-[#8696a0]">
              WhatsApp и Telegram — QR · Instagram — Meta OAuth · подключено {connectedCount}/3
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-2 text-sm font-semibold text-[#111b21] shadow-sm dark:bg-[#111b21] dark:text-[#e9edef]"
          >
            <RefreshCw className="h-4 w-4 text-[#00a884]" /> Обновить
          </button>
        </div>

        <div className="wa-panel relative space-y-3 p-4 md:p-5">
          {disclaimer ? (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-800 dark:text-amber-200">
              {disclaimer}
            </div>
          ) : null}
          {error ? (
            <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          ) : null}
          {ok ? (
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-800 dark:text-emerald-300">
              {ok}
            </div>
          ) : null}

          <div className="space-y-3">
            {rows.map((row) => {
              const meta = META[row.type];
              const Icon = meta.icon;
              const expanded = open === row.type;
              const qr = qrByType[row.type];
              const waiting = row.state === 'CONNECTING' || Boolean(qr);
              return (
                <section
                  key={row.type}
                  className={`overflow-hidden rounded-2xl border border-[#e9edef] bg-white transition dark:border-[#222d34] dark:bg-[#202c33] ${
                    expanded ? 'shadow-[0_10px_30px_rgba(11,20,26,0.08)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.28)]' : ''
                  }`}
                >
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
                    onClick={() => setOpen(expanded ? null : row.type)}
                  >
                    <span
                      className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-white ${meta.color} ${meta.glow}`}
                    >
                      <Icon className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#111b21] dark:text-[#e9edef]">
                          {meta.label}
                        </span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.soft}`}>
                          {stateLabel(row.state)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#667781] dark:text-[#8696a0]">
                        {row.accountLabel
                          ? row.accountLabel
                          : row.hint ||
                            (row.qrSupported
                              ? 'Подключение через QR Linked Devices'
                              : 'Подключение через Meta OAuth')}
                      </p>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 text-[#8696a0] transition ${expanded ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {expanded ? (
                    <div className="space-y-3 border-t border-[#e9edef] px-4 py-4 dark:border-[#222d34]">
                      {row.hint ? (
                        <p className="text-sm text-[#667781] dark:text-[#8696a0]">{row.hint}</p>
                      ) : null}

                      {waiting && row.qrSupported ? (
                        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[#00a884]/40 bg-[#00a884]/5 p-5">
                          {qr ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={qr}
                              alt={`QR ${meta.label}`}
                              className="h-56 w-56 rounded-2xl bg-white p-3 shadow-lg"
                            />
                          ) : (
                            <div className="flex h-56 w-56 items-center justify-center rounded-2xl bg-white text-sm text-[#8696a0] shadow-inner dark:bg-[#111b21]">
                              <LoaderCircle className="mr-2 h-4 w-4 animate-spin text-[#00a884]" /> Ждём QR…
                            </div>
                          )}
                          <p className="max-w-sm text-center text-sm text-[#667781] dark:text-[#8696a0]">
                            Откройте {meta.label} → Связанные устройства → Сканировать QR
                          </p>
                        </div>
                      ) : null}

                      {row.ready ? (
                        <div className="rounded-xl border border-[#00a884]/25 bg-[#00a884]/10 px-3.5 py-2.5 text-sm text-[#128c7e] dark:text-[#25d366]">
                          Аккаунт: <strong>{row.accountLabel || 'подключён'}</strong>
                          {row.provider ? ` · ${row.provider}` : ''}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap gap-2">
                        {!row.ready ? (
                          <button
                            type="button"
                            disabled={busy === row.type}
                            onClick={() => void onConnect(row.type)}
                            className={`wa-btn-primary inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold disabled:opacity-60 ${meta.color}`}
                          >
                            {busy === row.type ? (
                              <LoaderCircle className="h-4 w-4 animate-spin" />
                            ) : row.oauthSupported ? (
                              <KeyRound className="h-4 w-4" />
                            ) : (
                              <PlugZap className="h-4 w-4" />
                            )}
                            {row.oauthSupported ? 'Подключить через Meta' : 'Подключить'}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy === row.type}
                          onClick={() => void onReconnect(row.type)}
                          className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-[#111b21] shadow-sm disabled:opacity-60 dark:bg-[#111b21] dark:text-[#e9edef]"
                        >
                          <RefreshCw className="h-4 w-4 text-[#00a884]" /> Переподключить
                        </button>
                        <button
                          type="button"
                          disabled={busy === row.type || row.state === 'DISCONNECTED'}
                          onClick={() => void onDisconnect(row.type)}
                          className="inline-flex items-center gap-2 rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-600 disabled:opacity-60 dark:text-red-300"
                        >
                          <Unplug className="h-4 w-4" /> Отключить
                        </button>
                      </div>
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
