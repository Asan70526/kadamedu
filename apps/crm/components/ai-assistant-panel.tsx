'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Bot,
  LoaderCircle,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Sparkles,
  TrendingUp,
  UserRound,
} from 'lucide-react';
import {
  fetchAiSalesOverview,
  fetchKnowledge,
  postDirectorChat,
  type AiSalesOverview,
  type KnowledgeEntry,
} from '@/lib/api';

type Props = { token: string; canWrite?: boolean };
type ChatRow = { role: 'user' | 'assistant'; text: string };

const SUGGESTED_PROMPTS = [
  'Какая сейчас общая конверсия и сколько выигранных заявок?',
  'Покажи расклад по группам и контингенту OQU по филиалам',
  'Сколько лидов ждут оплату и ваучер OQU?',
  'Сделай краткую сводку по отказам и проигранным лидам',
];

export function AiAssistantPanel({ token, canWrite = false }: Props) {
  const [overview, setOverview] = useState<AiSalesOverview | null>(null);
  const [knowledge, setKnowledge] = useState<KnowledgeEntry[]>([]);
  const [question, setQuestion] = useState('');
  const [showKb, setShowKb] = useState(false);
  const [chat, setChat] = useState<ChatRow[]>([
    {
      role: 'assistant',
      text: 'Здравствуйте! Я AI-ассистент руководителя KADAMEDU. Спрашивайте про воронку заявок, конверсию, оплату, ваучеры OQU и эффективность каналов.',
    },
  ]);
  const [loading, setLoading] = useState(true);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [sales, kb] = await Promise.all([
        fetchAiSalesOverview(token),
        fetchKnowledge(token).catch(() => [] as KnowledgeEntry[]),
      ]);
      setOverview(sales);
      setKnowledge(kb);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить AI');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function askQuestion(qText: string) {
    const q = qText.trim();
    if (!q || asking) return;
    setAsking(true);
    setQuestion('');
    setChat((prev) => [...prev, { role: 'user', text: q }]);
    try {
      const res = await postDirectorChat(token, q);
      setChat((prev) => [...prev, { role: 'assistant', text: res.answer }]);
      if (res.data) setOverview(res.data);
    } catch (err) {
      setChat((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Ошибка ответа AI',
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  function onAsk(event: FormEvent) {
    event.preventDefault();
    void askQuestion(question);
  }

  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-ink-400">
        <LoaderCircle className="mr-2 h-5 w-5 animate-spin" />
        Загрузка AI-контура…
      </div>
    );
  }

  const k = overview?.kpis;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">
            Искусственный интеллект
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold text-ink-900 sm:text-3xl">
            <Sparkles className="h-7 w-7 text-brand-600" />
            AI-помощник руководителя
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            Анализ воронки CRM в реальном времени · OQU:{' '}
            {overview?.oqu?.available ? 'подключён' : 'ожидает синхронизации'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {knowledge.length > 0 || canWrite ? (
            <button
              type="button"
              onClick={() => setShowKb((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-card px-3.5 py-2 text-xs font-semibold text-ink-700 transition hover:border-brand-600"
            >
              <BookOpen className="h-3.5 w-3.5 text-brand-600" />
              База знаний ({knowledge.length})
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-card px-3.5 py-2 text-xs font-semibold text-ink-700 transition hover:border-brand-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Обновить
          </button>
        </div>
      </header>

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      ) : null}

      {/* Quick KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="crm-card p-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-400">Всего заявок</p>
          <p className="mt-1 text-2xl font-semibold text-ink-900">{k?.totalLeads ?? 0}</p>
        </div>
        <div className="crm-card p-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-400">Конверсия</p>
          <p className="mt-1 flex items-center gap-1.5 text-2xl font-semibold text-emerald-600">
            <TrendingUp className="h-5 w-5" />
            {k?.conversionPercent != null ? `${k.conversionPercent}%` : '0%'}
          </p>
        </div>
        <div className="crm-card p-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-400">Ждут оплату / ваучер</p>
          <p className="mt-1 text-2xl font-semibold text-amber-600">
            {(k?.awaitingPayment ?? 0) + (k?.awaitingVoucher ?? 0)}
          </p>
        </div>
        <div className="crm-card p-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-400">Ответов ИИ в чатах</p>
          <p className="mt-1 text-2xl font-semibold text-brand-600">{k?.aiMessages ?? 0}</p>
        </div>
      </div>

      {showKb && knowledge.length > 0 ? (
        <section className="crm-card p-5">
          <h2 className="text-sm font-semibold text-ink-900">
            Активная база знаний AI ({knowledge.length} записей)
          </h2>
          <div className="mt-3 grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
            {knowledge.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-ink-100 bg-ink-50/50 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-brand-600 uppercase">{item.category}</span>
                  <span className="rounded bg-ink-200/70 px-1.5 py-0.5 text-[10px] font-semibold">
                    {item.language}
                  </span>
                </div>
                <p className="mt-1 font-bold text-ink-900">{item.question}</p>
                <p className="mt-1 line-clamp-2 text-ink-500">{item.answer}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="crm-card flex min-h-[460px] flex-col overflow-hidden">
        {/* Suggested prompts bar */}
        <div className="border-b border-ink-100 bg-ink-50/60 px-4 py-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-ink-500">
            <MessageSquarePlus className="h-3.5 w-3.5 text-brand-600" />
            Быстрые вопросы руководителю:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTED_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={asking}
                onClick={() => void askQuestion(prompt)}
                className="rounded-full border border-ink-200 bg-card px-3 py-1 text-xs font-medium text-ink-700 transition hover:border-brand-600 hover:text-brand-600 disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        {/* Chat history */}
        <div className="flex-1 space-y-3 overflow-auto p-4 sm:p-5">
          {chat.map((row, index) => (
            <div
              key={`${row.role}-${index}`}
              className={`flex items-start gap-2.5 ${
                row.role === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              {row.role === 'assistant' ? (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <Bot className="h-4 w-4" />
                </span>
              ) : null}
              <div
                className={`max-w-[82%] whitespace-pre-wrap rounded-xl px-4 py-3 text-sm leading-relaxed ${
                  row.role === 'user'
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'border border-ink-100 bg-ink-50/80 text-ink-800'
                }`}
              >
                {row.text}
              </div>
              {row.role === 'user' ? (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                  <UserRound className="h-4 w-4" />
                </span>
              ) : null}
            </div>
          ))}
          {asking ? (
            <div className="flex items-center gap-2 text-xs text-ink-400">
              <LoaderCircle className="h-4 w-4 animate-spin text-brand-600" />
              AI анализирует показатели воронки…
            </div>
          ) : null}
        </div>

        {/* Input form */}
        <form onSubmit={onAsk} className="flex gap-2 border-t border-ink-200 bg-card p-3 sm:p-4">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Задайте вопрос по лидам, конверсии, оплатам или работе менеджеров…"
            className="crm-input flex-1"
          />
          <button
            type="submit"
            disabled={asking || !question.trim()}
            className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-700 disabled:opacity-50"
          >
            {asking ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Спросить
          </button>
        </form>
      </div>
    </div>
  );
}
