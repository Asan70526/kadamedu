'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  LoaderCircle,
  LogIn,
  MonitorOff,
  RefreshCw,
  Smartphone,
  Unplug,
} from 'lucide-react';
import {
  disconnectMessaging,
  fetchInstagramBridge,
  instagramApproved,
  instagramCode,
  instagramLogin,
  instagramRetry,
  saveInstagramHourlyLimit,
  type InstagramBridgeDetails,
  type InstagramBridgeInfo,
} from '@/lib/api';
import { connectRealtime } from '@/lib/realtime';

const OFFLINE_TEXT =
  'Компьютер выключен или не в сети. Старые чаты доступны, ответы ждут в очереди и уйдут после включения.';

/** Short status for the Integrations row. */
export function instagramStateLabel(info: InstagramBridgeInfo, hasChannel: boolean): string {
  if (!info.online) return hasChannel ? 'Компьютер выключен или не в сети' : 'Отключён';
  switch (info.state) {
    case 'CONNECTED':
      return 'Подключён';
    case 'NEED_CODE':
      return 'Нужен код подтверждения';
    case 'NEED_APPROVAL':
      return 'Подтвердите вход в приложении';
    case 'BLOCKED':
      return 'Временная блокировка Instagram, попробуйте позже';
    case 'SESSION_EXPIRED':
      return 'Сессия истекла, войдите снова';
    case 'CONNECTING':
      return 'Входим в Instagram…';
    case 'LOGIN_FAILED':
      return 'Вход не удался';
    default:
      return 'Отключён';
  }
}

function codeText(info: InstagramBridgeInfo): string {
  if (info.codeMethod === 'email') return 'Instagram отправил код на почту аккаунта.';
  if (info.codeMethod === 'totp') return 'Введите код из приложения двухфакторной защиты (Google Authenticator и т. п.).';
  return info.codeHint
    ? `Instagram отправил код в SMS на номер ${info.codeHint}. Если включено приложение 2FA — введите код из него.`
    : 'Instagram отправил код в SMS (или откройте приложение двухфакторной защиты).';
}

function timeText(epochSeconds: number | null | undefined): string {
  if (!epochSeconds) return '';
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Almaty', hour: '2-digit', minute: '2-digit' })
    .format(new Date(epochSeconds * 1000));
}

export function InstagramBridgeBox({
  token,
  connected,
  onChanged,
}: {
  token: string;
  connected: boolean;
  onChanged: () => void;
}) {
  const [info, setInfo] = useState<InstagramBridgeDetails | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [limit, setLimit] = useState('');
  const [limitSaved, setLimitSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await fetchInstagramBridge(token);
      setInfo(data);
      setLimit((prev) => prev || String(data.hourlyLimit));
    } catch {
      /* keep the last state */
    }
  }, [token]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 4000);
    let socket: ReturnType<typeof connectRealtime> | null = null;
    try {
      socket = connectRealtime(token);
      socket.on('messaging.igbridge', () => void load());
    } catch {
      /* polling is enough */
    }
    return () => {
      window.clearInterval(timer);
      socket?.disconnect();
    };
  }, [token, load]);

  // Once Instagram accepts the login: hide the form and refresh the row above.
  const state = info?.state;
  useEffect(() => {
    if (state === 'CONNECTED') {
      setShowForm(false);
      setBusy('');
      onChanged();
    }
    if (state && state !== 'CONNECTING') setBusy((value) => (value === 'login' || value === 'code' ? '' : value));
  }, [state, onChanged]);

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError('');
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не получилось');
      setBusy('');
      return;
    }
    if (key !== 'login' && key !== 'code') setBusy('');
  }

  async function submitLogin(event: React.FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError('Введите логин и пароль Instagram');
      return;
    }
    const secret = password;
    setPassword(''); // the password is not kept in the page either
    await run('login', () => instagramLogin(token, username.trim(), secret));
  }

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    if (!code.trim()) return;
    const value = code.trim();
    setCode('');
    await run('code', () => instagramCode(token, value));
  }

  if (!info) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] bg-ink-50 p-3">
        <LoaderCircle className="h-4 w-4 animate-spin text-brand-600" />
        Загрузка…
      </div>
    );
  }

  const loginForm = (
    <form onSubmit={(event) => void submitLogin(event)} className="space-y-2.5 rounded-lg border border-[var(--color-line)] bg-card p-3.5">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="block text-xs font-medium text-ink-600">
          Логин Instagram
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="kadamedu"
            className="crm-input mt-1"
          />
        </label>
        <label className="block text-xs font-medium text-ink-600">
          Пароль
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            className="crm-input mt-1"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!!busy || !info.online} className="btn btn-primary btn-sm">
          {busy === 'login' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
          Войти
        </button>
        {showForm && connected ? (
          <button type="button" onClick={() => setShowForm(false)} className="btn btn-ghost btn-sm">Отмена</button>
        ) : null}
      </div>
      <p className="text-[11px] text-ink-500">
        Пароль один раз передаётся компьютеру в офисе и нигде не сохраняется: ни в базе, ни на диске. Дальше вход идёт по
        сохранённой сессии. Вход неофициальный, поэтому Instagram иногда просит подтверждение.
      </p>
    </form>
  );

  let body: React.ReactNode = null;
  if (!info.online) {
    body = (
      <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
        <MonitorOff className="mt-0.5 h-4 w-4 shrink-0" />
        <p>{OFFLINE_TEXT}</p>
      </div>
    );
  } else if (info.state === 'CONNECTING' || busy === 'login' || busy === 'code') {
    body = (
      <div className="flex items-center gap-2.5 rounded-lg border border-[var(--color-line)] bg-ink-50 p-3">
        <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-brand-600" />
        <p>{info.message || 'Входим в Instagram… Это может занять до минуты.'}</p>
      </div>
    );
  } else if (info.state === 'NEED_CODE') {
    body = (
      <form onSubmit={(event) => void submitCode(event)} className="space-y-2.5 rounded-lg border border-brand-200 bg-brand-50/50 p-3.5 dark:border-brand-900/50 dark:bg-brand-950/20">
        <p className="flex items-start gap-2 text-ink-800">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
          <span>
            {info.message ? <span className="block font-medium text-red-600">{info.message}</span> : null}
            {codeText(info)}
          </span>
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-xs font-medium text-ink-600">
            Введите код
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              className="crm-input mt-1 w-40 tracking-widest"
            />
          </label>
          <button type="submit" disabled={!!busy || !code.trim()} className="btn btn-primary btn-sm">Подтвердить</button>
        </div>
      </form>
    );
  } else if (info.state === 'NEED_APPROVAL') {
    body = (
      <div className="space-y-2.5 rounded-lg border border-brand-200 bg-brand-50/50 p-3.5 dark:border-brand-900/50 dark:bg-brand-950/20">
        <p className="flex items-start gap-2 text-ink-800">
          <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
          <span>
            Instagram просит подтвердить вход. Откройте приложение Instagram на телефоне с этим аккаунтом: появится
            «Это вы?» или «Попытка входа на устройстве Google Pixel 8 Pro» — это компьютер в офисе.
          </span>
        </p>
        {info.approvalNumber ? (
          <div className="flex items-center gap-4 rounded-lg bg-card p-3">
            <span className="flex h-16 w-20 shrink-0 items-center justify-center rounded-xl border-2 border-brand-500 text-3xl font-bold text-ink-900">
              {info.approvalNumber}
            </span>
            <span className="text-ink-700">
              На телефоне нажмите это число: <span className="font-semibold">{info.approvalNumber}</span>. Потом нажмите
              «Я подтвердил».
            </span>
          </div>
        ) : (
          <p className="rounded-lg bg-amber-50 p-2.5 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            Если телефон просит «нажать на число, показанное на другом устройстве», а здесь числа нет — не угадывайте и не
            нажимайте «Нет, это не я». Закройте окно на телефоне крестиком и нажмите «Я подтвердил». Если вход снова
            не пройдёт, подождите 30 минут: Instagram перестанет спрашивать так часто.
          </p>
        )}
        <button type="button" disabled={!!busy} onClick={() => void run('approved', () => instagramApproved(token))} className="btn btn-primary btn-sm">
          {busy === 'approved' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          Я подтвердил
        </button>
      </div>
    );
  } else if (info.state === 'BLOCKED') {
    body = (
      <div className="space-y-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-100">
        <p className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Временная блокировка Instagram, попробуйте позже. Мост остановился, чтобы не навредить аккаунту
            {info.retryAt ? ` и сам попробует снова после ${timeText(info.retryAt)}` : ''}. Ответы ждут в очереди.
          </span>
        </p>
        <button type="button" disabled={!!busy} onClick={() => void run('retry', () => instagramRetry(token))} className="btn btn-secondary btn-sm">
          <RefreshCw className="h-3.5 w-3.5" />
          Попробовать сейчас
        </button>
      </div>
    );
  } else if (info.state === 'CONNECTED' && !showForm) {
    body = (
      <div className="space-y-3">
        <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <p>
            Подключён <span className="font-medium">@{info.username || '—'}</span>. Компьютер в сети, Direct проверяется
            каждые 20–40 секунд.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-xs font-medium text-ink-600">
            Лимит отправленных сообщений в час
            <input
              value={limit}
              onChange={(e) => {
                setLimit(e.target.value.replace(/\D/g, ''));
                setLimitSaved(false);
              }}
              inputMode="numeric"
              className="crm-input mt-1 w-28"
            />
          </label>
          <button
            type="button"
            disabled={!!busy || !limit}
            onClick={() => void run('limit', async () => {
              await saveInstagramHourlyLimit(token, Number(limit));
              setLimitSaved(true);
            })}
            className="btn btn-secondary btn-sm"
          >
            Сохранить
          </button>
          <span className="pb-2 text-xs text-ink-500">
            {limitSaved ? 'Сохранено · ' : ''}за последний час отправлено {info.sentLastHour} из {info.hourlyLimit}
            {info.queued ? ` · в очереди ${info.queued}` : ''}
          </span>
        </div>
        <button type="button" onClick={() => setShowForm(true)} className="btn btn-secondary btn-sm">
          <RefreshCw className="h-3.5 w-3.5" />
          Переподключить
        </button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-2.5">
        {info.state === 'SESSION_EXPIRED' ? (
          <p className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Сессия истекла, войдите снова.
          </p>
        ) : null}
        {info.state === 'LOGIN_FAILED' && info.message ? (
          <p className="flex items-center gap-2 text-red-600">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {info.message}
          </p>
        ) : null}
        {showForm && connected ? (
          <p className="text-ink-600">
            Войдите снова в этот же аккаунт или в другой. Другой аккаунт станет новым каналом, старые диалоги останутся в истории.
          </p>
        ) : null}
        {loginForm}
      </div>
    );
  }

  const hasSession = !['LOGGED_OUT', 'DISCONNECTED'].includes(info.state);
  return (
    <div className="space-y-2.5">
      {body}
      {error ? <p className="text-red-600">{error}</p> : null}
      {hasSession && !connected && info.online ? (
        <button
          type="button"
          disabled={!!busy}
          onClick={() => {
            if (!window.confirm('Отключить Instagram? Компьютер выйдет из аккаунта и удалит сессию. Старые чаты останутся.')) return;
            void run('logout', async () => {
              await disconnectMessaging(token, 'INSTAGRAM');
              onChanged();
            });
          }}
          className="btn btn-ghost btn-sm text-red-600"
        >
          <Unplug className="h-3.5 w-3.5" />
          Отключить
        </button>
      ) : null}
      <p className="text-[11px] text-ink-500">
        Защита аккаунта: одно постоянное «устройство», не больше {info.hourlyLimit} сообщений в час, ответ ИИ уходит через
        10–40 секунд. Если Instagram пишет «подождите» или просит подтверждение, мост останавливается и пробует снова не
        раньше чем через 30 минут или по кнопке. Ответы старше 3 дней не отправляются.
      </p>
    </div>
  );
}
