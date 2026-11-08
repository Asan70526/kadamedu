'use client';

import { useEffect, useState } from 'react';
import {
  LoaderCircle,
  MessageSquare,
  Target,
  UserRound,
  Users,
} from 'lucide-react';
import {
  fetchBoard,
  fetchClients,
  fetchConversationStats,
  fetchUsers,
  type BoardResponse,
  type ConversationStats,
} from '@/lib/api';
import { statusColor, statusLabel } from '@/lib/labels';

type Tab = 'dashboard' | 'leads' | 'clients' | 'wazzup' | 'users';

type Props = {
  token: string;
  role: string;
  onNavigate: (tab: Tab) => void;
};

export function DashboardPanel({ token, role, onNavigate }: Props) {
  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [clientsTotal, setClientsTotal] = useState(0);
  const [usersTotal, setUsersTotal] = useState<number | null>(null);
  const [convStats, setConvStats] = useState<ConversationStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const [boardData, clients] = await Promise.all([
          fetchBoard(token),
          fetchClients(token, { pageSize: 1 }),
        ]);
        if (cancelled) return;
        setBoard(boardData);
        setClientsTotal(clients.total);

        try {
          const stats = await fetchConversationStats(token);
          if (!cancelled) setConvStats(stats);
        } catch {
          if (!cancelled) setConvStats(null);
        }

        if (role === 'ADMIN' || role === 'SUPERVISOR') {
          try {
            const users = await fetchUsers(token);
            if (!cancelled) setUsersTotal(users.total);
          } catch {
            if (!cancelled) setUsersTotal(null);
          }
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Не удалось загрузить стол');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [token, role]);

  const countBy = (status: string) =>
    board?.columns.find((col) => col.status === status)?.count ?? 0;

  const cards = [
    { label: 'Всего лидов', value: board?.total ?? 0, color: '#2563eb', onClick: () => onNavigate('leads') },
    { label: statusLabel('NEW'), value: countBy('NEW'), color: statusColor('NEW'), onClick: () => onNavigate('leads') },
    {
      label: statusLabel('AWAITING_PAYMENT'),
      value: countBy('AWAITING_PAYMENT'),
      color: statusColor('AWAITING_PAYMENT'),
      onClick: () => onNavigate('leads'),
    },
    {
      label: statusLabel('ENROLLED'),
      value: countBy('ENROLLED'),
      color: statusColor('ENROLLED'),
      onClick: () => onNavigate('leads'),
    },
    {
      label: statusLabel('REJECTED'),
      value: countBy('REJECTED'),
      color: statusColor('REJECTED'),
      onClick: () => onNavigate('leads'),
    },
    { label: 'Клиенты', value: clientsTotal, color: '#0ea5e9', onClick: () => onNavigate('clients') },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-ink-500">
        <LoaderCircle className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink-900">Рабочий стол</h1>
        <p className="mt-1 text-sm text-ink-500">Живые цифры по воронке, клиентам и диалогам</p>
      </div>

      {error ? <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {cards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.onClick}
            className="crm-card px-4 py-4 text-left transition hover:border-brand-600"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">{card.label}</p>
            <p className="mt-2 text-2xl font-extrabold text-ink-900">{card.value}</p>
            <span className="mt-3 block h-1 w-10 rounded-full" style={{ background: card.color }} />
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <button
          type="button"
          onClick={() => onNavigate('leads')}
          className="crm-card flex items-start gap-3 p-5 text-left hover:border-brand-600"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
            <Target className="h-5 w-5" />
          </span>
          <div>
            <p className="font-bold text-ink-900">Лиды</p>
            <p className="mt-1 text-sm text-ink-500">Канбан и таблица воронки</p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('clients')}
          className="crm-card flex items-start gap-3 p-5 text-left hover:border-brand-600"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600">
            <UserRound className="h-5 w-5" />
          </span>
          <div>
            <p className="font-bold text-ink-900">Клиенты</p>
            <p className="mt-1 text-sm text-ink-500">База родителей · {clientsTotal}</p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('wazzup')}
          className="crm-card flex items-start gap-3 p-5 text-left hover:border-brand-600"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
            <MessageSquare className="h-5 w-5" />
          </span>
          <div>
            <p className="font-bold text-ink-900">Чаты</p>
            <p className="mt-1 text-sm text-ink-500">
              {convStats
                ? `Открыто ${convStats.open} · непрочит. ${convStats.unread}`
                : 'WA · TG · IG диалоги'}
            </p>
          </div>
        </button>
      </div>

      {usersTotal !== null ? (
        <button
          type="button"
          onClick={() => onNavigate('users')}
          className="crm-card flex max-w-md items-start gap-3 p-5 text-left hover:border-brand-600"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600">
            <Users className="h-5 w-5" />
          </span>
          <div>
            <p className="font-bold text-ink-900">Команда</p>
            <p className="mt-1 text-sm text-ink-500">Пользователей: {usersTotal}</p>
          </div>
        </button>
      ) : null}
    </div>
  );
}
