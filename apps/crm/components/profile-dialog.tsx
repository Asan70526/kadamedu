'use client';

import { useEffect, useState } from 'react';
import { BellRing, CheckCircle2, LoaderCircle, Send, X } from 'lucide-react';
import {
  createTelegramLink,
  fetchHandoffSettings,
  fetchTelegramLink,
  saveHandoffSettings,
  unlinkTelegram,
  type HandoffTimings,
} from '@/lib/api';

/**
 * «Профиль»: Telegram alerts through @kadamedukrgbot (one-time link), browser notifications,
 * and — for admins — how fast unanswered chats are escalated.
 */
export function ProfileDialog({
  token,
  name,
  role,
  onClose,
}: {
  token: string;
  name: string;
  role: string;
  onClose: () => void;
}) {
  const [linked, setLinked] = useState<boolean | null>(null);
  const [bot, setBot] = useState('kadamedukrgbot');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const [timings, setTimings] = useState<HandoffTimings | null>(null);
  const [saved, setSaved] = useState(false);
  const [browserAlerts, setBrowserAlerts] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'denied',
  );
  const isAdmin = role === 'ADMIN';

  useEffect(() => {
    void fetchTelegramLink(token)
      .then((data) => {
        setLinked(data.linked);
        setBot(data.botUsername);
      })
      .catch(() => setLinked(false));
    if (isAdmin) void fetchHandoffSettings(token).then(setTimings).catch(() => undefined);
  }, [token, isAdmin]);

  // After opening the bot, wait for the link to complete.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      void fetchTelegramLink(token)
        .then((data) => {
          if (data.linked) {
            setLinked(true);
            setWaiting(false);
          }
        })
        .catch(() => undefined);
    }, 3000);
    const stop = window.setTimeout(() => setWaiting(false), 15 * 60 * 1000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [waiting, token]);

  async function connect() {
    setBusy(true);
    setError('');
    try {
      const { url } = await createTelegramLink(token);
      window.open(url, '_blank', 'noopener');
      setWaiting(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать ссылку');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await unlinkTelegram(token);
      setLinked(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отключить');
    } finally {
      setBusy(false);
    }
  }

  async function saveTimings() {
    if (!timings) return;
    setSaved(false);
    setError('');
    try {
      setTimings(await saveHandoffSettings(token, timings));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить');
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Профиль"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <p className="text-base font-semibold text-ink-900">{name}</p>
            <p className="text-[12px] text-ink-500">Профиль и уведомления</p>
          </div>
          <button type="button" aria-label="Закрыть" onClick={onClose} className="rounded p-1 text-ink-400 hover:text-ink-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        <section className="rounded-lg border border-[var(--color-line)] p-3.5">
          <p className="flex items-center gap-2 text-sm font-medium text-ink-900">
            <Send className="h-4 w-4 text-sky-500" />
            Уведомления в Telegram
          </p>
          <p className="mt-1 text-[13px] text-ink-500">
            Бот @{bot} пришлёт сообщение, когда ИИ передаст чат менеджеру или клиент долго ждёт ответа.
          </p>
          {linked === null ? (
            <LoaderCircle className="mt-3 h-4 w-4 animate-spin text-ink-400" />
          ) : linked ? (
            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                Подключено
              </span>
              <button type="button" disabled={busy} onClick={() => void disconnect()} className="btn btn-secondary btn-sm">
                Отключить
              </button>
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              <button type="button" disabled={busy} onClick={() => void connect()} className="btn btn-primary btn-sm">
                {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Подключить уведомления
              </button>
              {waiting ? (
                <p className="text-[12px] text-ink-500">
                  В Telegram откроется бот — нажмите в нём «Старт» (Start). Ссылка действует 15 минут.
                </p>
              ) : null}
            </div>
          )}
        </section>

        <section className="mt-3 rounded-lg border border-[var(--color-line)] p-3.5">
          <p className="flex items-center gap-2 text-sm font-medium text-ink-900">
            <BellRing className="h-4 w-4 text-amber-500" />
            Уведомления в браузере
          </p>
          <p className="mt-1 text-[13px] text-ink-500">
            Звук и всплывающее окно в CRM работают всегда. Системные уведомления показываются, даже когда вкладка свёрнута.
          </p>
          {browserAlerts === 'granted' ? (
            <p className="mt-2 text-[13px] font-medium text-emerald-700 dark:text-emerald-300">Включены</p>
          ) : typeof Notification !== 'undefined' && browserAlerts !== 'denied' ? (
            <button
              type="button"
              onClick={() => void Notification.requestPermission().then(setBrowserAlerts)}
              className="btn btn-secondary btn-sm mt-2"
            >
              Разрешить
            </button>
          ) : (
            <p className="mt-2 text-[12px] text-ink-500">Заблокированы в настройках браузера.</p>
          )}
        </section>

        {isAdmin && timings ? (
          <section className="mt-3 rounded-lg border border-[var(--color-line)] p-3.5">
            <p className="text-sm font-medium text-ink-900">Сроки ответа менеджера</p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-[12px] text-ink-600">
              <label className="flex flex-col gap-1">
                Напомнить через, мин
                <input
                  type="number"
                  min={1}
                  value={timings.reminderMinutes}
                  onChange={(e) => setTimings({ ...timings, reminderMinutes: Number(e.target.value) })}
                  className="crm-input"
                />
              </label>
              <label className="flex flex-col gap-1">
                Админу через, мин
                <input
                  type="number"
                  min={1}
                  value={timings.escalationMinutes}
                  onChange={(e) => setTimings({ ...timings, escalationMinutes: Number(e.target.value) })}
                  className="crm-input"
                />
              </label>
              <label className="flex flex-col gap-1">
                Просрочен через, ч
                <input
                  type="number"
                  min={1}
                  value={timings.overdueHours}
                  onChange={(e) => setTimings({ ...timings, overdueHours: Number(e.target.value) })}
                  className="crm-input"
                />
              </label>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <button type="button" onClick={() => void saveTimings()} className="btn btn-secondary btn-sm">
                Сохранить
              </button>
              {saved ? <span className="text-[12px] text-emerald-700 dark:text-emerald-300">Сохранено</span> : null}
            </div>
          </section>
        ) : null}

        {error ? <p className="mt-3 text-[13px] text-red-600">{error}</p> : null}
      </div>
    </div>
  );
}
