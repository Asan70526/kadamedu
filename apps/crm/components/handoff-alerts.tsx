'use client';

import { useEffect, useRef, useState } from 'react';
import { Headset, Timer, X } from 'lucide-react';
import { connectRealtime } from '@/lib/realtime';

type Alert = {
  key: string;
  conversationId: string;
  title: string;
  body: string;
  kind: 'handoff' | 'reminder';
};

const CHANNEL: Record<string, string> = { WHATSAPP: 'WhatsApp', TELEGRAM: 'Telegram', INSTAGRAM: 'Instagram' };

/** Two short tones (no audio file needed). Browsers allow it after the first click on the page. */
function playChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const tone = (frequency: number, start: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + 0.3);
    };
    tone(880, 0);
    tone(1320, 0.18);
    window.setTimeout(() => void ctx.close(), 800);
  } catch {
    /* sound is optional */
  }
}

/**
 * CRM-wide alerts: «Новый чат для менеджера» (AI handed a chat over) and «Клиент ждёт ответа»
 * reminders. Sound + toast; a click opens the chat.
 */
export function HandoffAlerts({ token, onOpenChat }: { token: string; onOpenChat: (conversationId: string) => void }) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const openRef = useRef(onOpenChat);
  openRef.current = onOpenChat;

  useEffect(() => {
    const socket = connectRealtime(token);
    const push = (alert: Alert) => {
      setAlerts((prev) => [alert, ...prev.filter((item) => item.conversationId !== alert.conversationId)].slice(0, 4));
      playChime();
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
        try {
          const note = new Notification(alert.title, { body: alert.body, tag: alert.conversationId });
          note.onclick = () => {
            window.focus();
            openRef.current(alert.conversationId);
          };
        } catch {
          /* ignore */
        }
      }
      window.setTimeout(() => {
        setAlerts((prev) => prev.filter((item) => item.key !== alert.key));
      }, 20_000);
    };

    socket.on('conversation.handoff', (payload: {
      conversationId?: string; clientName?: string | null; channelType?: string; alert?: boolean; handoffSummary?: string | null;
    }) => {
      if (!payload?.conversationId || payload.alert === false) return;
      push({
        key: `${payload.conversationId}:${Date.now()}`,
        conversationId: payload.conversationId,
        kind: 'handoff',
        title: 'Новый чат для менеджера',
        body: `${payload.clientName || 'Клиент'} · ${CHANNEL[payload.channelType ?? ''] ?? payload.channelType ?? ''}`,
      });
    });
    socket.on('conversation.reminder', (payload: {
      conversationId?: string; clientName?: string | null; channelType?: string; minutes?: number;
    }) => {
      if (!payload?.conversationId) return;
      push({
        key: `${payload.conversationId}:${Date.now()}`,
        conversationId: payload.conversationId,
        kind: 'reminder',
        title: `Клиент ждёт ответа ${payload.minutes ?? ''} мин`.trim(),
        body: `${payload.clientName || 'Клиент'} · ${CHANNEL[payload.channelType ?? ''] ?? payload.channelType ?? ''}`,
      });
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [token]);

  if (!alerts.length) return null;

  return (
    <div className="pointer-events-none fixed bottom-20 right-4 z-[60] flex w-[320px] max-w-[calc(100vw-2rem)] flex-col gap-2 md:bottom-4">
      {alerts.map((alert) => {
        const Icon = alert.kind === 'handoff' ? Headset : Timer;
        return (
          <div
            key={alert.key}
            role="alert"
            className="pointer-events-auto flex items-start gap-3 rounded-xl border border-[var(--color-line)] bg-card p-3 shadow-lg"
          >
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white ${
                alert.kind === 'handoff' ? 'bg-amber-500' : 'bg-red-500'
              }`}
            >
              <Icon className="h-4 w-4" />
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => {
                setAlerts((prev) => prev.filter((item) => item.key !== alert.key));
                onOpenChat(alert.conversationId);
              }}
            >
              <p className="text-[13px] font-semibold text-ink-900">{alert.title}</p>
              <p className="truncate text-[12px] text-ink-500">{alert.body}</p>
              <p className="mt-1 text-[12px] font-semibold text-brand-600">Открыть чат</p>
            </button>
            <button
              type="button"
              aria-label="Закрыть"
              onClick={() => setAlerts((prev) => prev.filter((item) => item.key !== alert.key))}
              className="shrink-0 rounded p-0.5 text-ink-400 hover:text-ink-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
