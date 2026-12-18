'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowUpRight, Users, Inbox, Wallet, GraduationCap,
  BellRing,
  Bot,
  CheckCircle2,
  Headset,
  Megaphone,
  MessageCircle,
  ChevronRight,
  LoaderCircle,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  createLead,
  fetchAiStatus,
  fetchAutomationRules,
  fetchBoard,
  fetchCampaigns,
  fetchClients,
  fetchConversations,
  fetchConversationStats,
  fetchMessagingStatus,
  fetchSiteCatalog,
  type AiStatusDto,
  type BoardResponse,
  type CampaignSummary,
  type ConversationRow,
  type ConversationStats,
  type Lead,
  type MessagingChannelStatus,
  type SiteCatalog,
} from '@/lib/api';
import { sourceLabel, statusColor, statusLabel } from '@/lib/labels';
import { KANBAN_VISIBLE_STATUSES } from '@kadamedu/shared';

const LeadDrawer = dynamic(
  () => import('@/components/lead-drawer').then((m) => m.LeadDrawer),
  { ssr: false },
);

type Tab =
  | 'dashboard'
  | 'leads'
  | 'clients'
  | 'wazzup'
  | 'ai'
  | 'analytics'
  | 'automation'
  | 'users'
  | 'integrations'
  | 'broadcasts';

type Props = {
  token: string;
  role: string;
  onOpenCampaign: (id: string) => void;
  onOpenChat: (id: string) => void;
  onNavigate: (tab: Tab) => void;
};

const CLOSED = new Set(['ENROLLED', 'REJECTED']);
const CHANNEL_NAMES: Record<MessagingChannelStatus['type'], string> = {
  WHATSAPP: 'WhatsApp',
  TELEGRAM: 'Telegram',
  INSTAGRAM: 'Instagram',
};

function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return 'только что';
  if (diffMin < 60) return `${diffMin} мин`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} дн`;
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function dueLabel(iso: string): { text: string; overdue: boolean } {
  const at = new Date(iso);
  const overdue = at.getTime() < Date.now();
  const time = at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const sameDay = at.toDateString() === new Date().toDateString();
  if (sameDay) return { text: overdue ? `просрочено · ${time}` : `сегодня · ${time}`, overdue };
  return {
    text: `${overdue ? 'просрочено · ' : ''}${at.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}`,
    overdue,
  };
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 5) return 'Доброй ночи';
  if (hour < 12) return 'Доброе утро';
  if (hour < 18) return 'Добрый день';
  return 'Добрый вечер';
}

function channelState(state: MessagingChannelStatus['state'] | undefined) {
  if (state === 'CONNECTED') return { text: 'Подключён', dot: 'bg-emerald-500' };
  if (state === 'CONNECTING') return { text: 'Подключается', dot: 'bg-amber-500' };
  if (state === 'ERROR') return { text: 'Ошибка', dot: 'bg-red-500' };
  return { text: 'Отключён', dot: 'bg-ink-300' };
}

function Section({
  title,
  action,
  children,
  className = '',
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`crm-card flex min-w-0 flex-col ${className}`}>
      <header className="flex h-12 items-center justify-between gap-3 border-b border-[var(--color-line)] px-4">
        <h2 className="crm-section-title">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-0.5 text-xs font-medium text-ink-500 hover:text-ink-900"
    >
      {children}
      <ChevronRight className="h-3.5 w-3.5" />
    </button>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-8 text-center text-[13px] text-ink-400">{children}</p>;
}

export function DashboardPanel({ token, role, onNavigate, onOpenChat, onOpenCampaign }: Props) {
  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [clientsTotal, setClientsTotal] = useState<number | null>(null);
  const [convStats, setConvStats] = useState<ConversationStats | null>(null);
  const [recentChats, setRecentChats] = useState<ConversationRow[]>([]);
  const [site, setSite] = useState<SiteCatalog | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusDto | null>(null);
  const [channels, setChannels] = useState<MessagingChannelStatus[]>([]);
  const [automationOn, setAutomationOn] = useState<number | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [openLeadId, setOpenLeadId] = useState<string | null>(null);

  const [showQuickLead, setShowQuickLead] = useState(false);
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickOk, setQuickOk] = useState('');
  const [quickForm, setQuickForm] = useState({
    parentName: '',
    phone: '',
    childName: '',
    childAge: '8',
    branchId: '',
    courseId: '',
    comment: '',
  });

  const isAdmin = role === 'ADMIN' || role === 'SUPERVISOR';

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError('');
      const results = await Promise.allSettled([
        fetchBoard(token),
        fetchClients(token, { pageSize: 1 }),
        fetchSiteCatalog(),
        fetchConversationStats(token),
        fetchConversations(token, { pageSize: 6 }),
        fetchAiStatus(token),
        fetchMessagingStatus(token),
        isAdmin ? fetchAutomationRules(token) : Promise.resolve(null),
        fetchCampaigns(token),
      ]);
      const [boardR, clientsR, siteR, statsR, chatsR, aiR, channelsR, rulesR, campaignsR] = results;
      if (campaignsR.status === 'fulfilled') setCampaigns(campaignsR.value.items);
      if (boardR.status === 'fulfilled') setBoard(boardR.value);
      else setError(boardR.reason instanceof Error ? boardR.reason.message : 'Не удалось загрузить данные');
      if (clientsR.status === 'fulfilled') setClientsTotal(clientsR.value.total);
      if (siteR.status === 'fulfilled') {
        const data = siteR.value;
        setSite(data);
        setQuickForm((prev) => ({
          ...prev,
          branchId: prev.branchId || data.branches?.[0]?.id || '',
          courseId: prev.courseId || data.courses?.[0]?.id || '',
        }));
      }
      if (statsR.status === 'fulfilled') setConvStats(statsR.value);
      if (chatsR.status === 'fulfilled') setRecentChats(chatsR.value.items.slice(0, 6));
      if (aiR.status === 'fulfilled') setAiStatus(aiR.value);
      if (channelsR.status === 'fulfilled') setChannels(channelsR.value.channels);
      if (rulesR.status === 'fulfilled' && rulesR.value) {
        setAutomationOn(rulesR.value.filter((rule) => rule.isEnabled).length);
      }
      setLoading(false);
      setRefreshing(false);
    },
    [token, isAdmin],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  async function onCreateQuickLead(event: FormEvent) {
    event.preventDefault();
    setQuickSaving(true);
    setError('');
    setQuickOk('');
    try {
      await createLead(token, {
        parentName: quickForm.parentName.trim(),
        phone: quickForm.phone.trim(),
        childName: quickForm.childName.trim(),
        childAge: Number(quickForm.childAge) || 7,
        branchId: quickForm.branchId || site?.branches?.[0]?.id || '',
        courseId: quickForm.courseId || site?.courses?.[0]?.id || '',
        comment: quickForm.comment.trim() || undefined,
        source: 'MANUAL',
      });
      setQuickForm((prev) => ({ ...prev, parentName: '', phone: '', childName: '', comment: '' }));
      setShowQuickLead(false);
      setQuickOk('Заявка создана и добавлена в воронку.');
      await loadData(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать заявку');
    } finally {
      setQuickSaving(false);
    }
  }

  const leads = useMemo(() => (board?.columns ?? []).flatMap((col) => col.items ?? []), [board]);
  const countBy = (status: string) => board?.columns.find((col) => col.status === status)?.count ?? 0;
  const total = board?.total ?? 0;
  const enrolled = countBy('ENROLLED');
  const inWork = Math.max(0, total - enrolled - countBy('REJECTED'));
  const awaiting = countBy('AWAITING_PAYMENT') + countBy('AWAITING_VOUCHER');
  const conversion = total > 0 ? Math.round((enrolled / total) * 100) : 0;

  const tasks = useMemo(() => {
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);
    return leads
      .filter(
        (lead) =>
          lead.nextActionAt &&
          !CLOSED.has(lead.status) &&
          new Date(lead.nextActionAt).getTime() <= endOfDay.getTime(),
      )
      .sort((a, b) => Date.parse(a.nextActionAt ?? '') - Date.parse(b.nextActionAt ?? ''));
  }, [leads]);

  const newLeads = useMemo(
    () => leads.filter((lead) => lead.status === 'NEW' && !tasks.some(task => task.id === lead.id)),
    [leads, tasks],
  );

  const queueSize = tasks.length + newLeads.length;
  const [focus, setFocus] = useState('');
  const [query, setQuery] = useState('');
  const recentLeads = useMemo(
    () =>
      [...leads]
        .sort((a, b) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? ''))
        .slice(0, 6),
    [leads],
  );

  const funnel = KANBAN_VISIBLE_STATUSES.map((status) => ({
    status,
    count: countBy(status),
  }));
  const funnelTotal = funnel.reduce((sum, row) => sum + row.count, 0);

  const kpis = [
    { icon: Users, color: '#4063dd', match: (lead: Lead) => !CLOSED.has(lead.status), label: 'Лидов в работе', value: inWork, hint: `всего ${total}` },
    { icon: Inbox, color: '#008579', match: (lead: Lead) => lead.status === 'NEW', label: 'Новые', value: countBy('NEW'), hint: 'ждут первого контакта' },
    { icon: Wallet, color: '#cc730f', match: (lead: Lead) => ['AWAITING_PAYMENT','AWAITING_VOUCHER'].includes(lead.status), label: 'Ожидают оплаты', value: awaiting, hint: 'оплата или ваучер' },
    { icon: GraduationCap, color: '#8353ce', match: (lead: Lead) => lead.status === 'ENROLLED', label: 'Записаны', value: enrolled, hint: `конверсия ${conversion}%` },
  ];

  const current = kpis.find(item => item.label === focus);
  const filtered = leads.filter(lead => current?.match(lead) &&
    [lead.parentName, lead.childName, lead.phone, lead.course?.title, lead.number].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const activeCampaigns = campaigns.filter((item) => ['SCHEDULED', 'RUNNING', 'PAUSED'].includes(item.status));
  const needsCheck = campaigns.reduce((sum, item) => sum + (item.counts.PAID_PENDING ?? 0), 0);
  const attention = [
    convStats?.managerWaiting
      ? {
          key: 'manager', icon: Headset, tab: 'wazzup' as Tab,
          title: `${convStats.managerWaiting} ${convStats.managerWaiting === 1 ? 'клиент ждёт' : 'клиентов ждут'} менеджера`,
          hint: convStats.managerOverdue ? `${convStats.managerOverdue} — дольше ${convStats.overdueHours ?? 2} ч` : 'вкладка «Менеджер» в чатах',
          tone: convStats.managerOverdue
            ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-100'
            : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100',
        }
      : null,
    convStats?.unread
      ? {
          key: 'unread', icon: MessageCircle, tab: 'wazzup' as Tab,
          title: `${convStats.unread} непрочитанных`,
          hint: 'новые сообщения в чатах',
          tone: 'border-brand-100 bg-brand-50 text-brand-700',
        }
      : null,
    needsCheck
      ? {
          key: 'paid', icon: CheckCircle2, tab: 'broadcasts' as Tab,
          title: `Проверить оплату · ${needsCheck}`,
          hint: 'Сверьте поступления и отметьте оплату',
          tone: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-100',
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));

  const today = new Date().toLocaleDateString('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5">
      <div className="dash-hero flex flex-wrap items-end justify-between gap-3 rounded-2xl p-5 sm:p-6">
        <div>
          <p className="text-[13px] first-letter:uppercase text-white/85">{today}</p>
          <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-white">{greeting()}</h1>
          <p className="mt-1 text-[13px] text-white/80">
            {loading ? 'Загружаю…' : error ? 'Не удалось обновить данные' :
              <>Задач на сегодня · {queueSize}<span className="hidden sm:inline"> &nbsp; / &nbsp; Чатов у менеджеров · {convStats?.manager ?? '—'}</span></>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            title="Обновить"
            onClick={() => void loadData(true)}
            className="btn btn-secondary !w-9 !border-white/30 !bg-white/15 !px-0 !text-white hover:!bg-white/25"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" onClick={() => setShowQuickLead(true)} className="btn !bg-white !text-brand-700 hover:!bg-white/90">
            <Plus className="h-4 w-4" />
            Новая заявка
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {quickOk ? (
        <p className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          {quickOk}
        </p>
      ) : null}

      {total > leads.length && <p className="crm-muted">Задачи и списки составлены по {leads.length} из {total} заявок. Для поиска по всей базе откройте <LinkButton onClick={() => onNavigate('leads')}>Лиды</LinkButton></p>}
      {/* What needs a person right now */}
      {!loading && attention.length ? (
        <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,290px),1fr))]">
          {attention.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.tab)}
                className={`crm-card crm-card-interactive flex items-center gap-3 p-3.5 text-left ${item.tone}`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/70 dark:bg-black/20">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">{item.title}</span>
                  <span className="block truncate text-xs opacity-80">{item.hint}</span>
                </span>
                <ChevronRight className="ml-auto h-4 w-4 shrink-0 opacity-60" />
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Key numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            aria-pressed={focus === kpi.label}
            onClick={() => { setQuery(''); setFocus(focus === kpi.label ? '' : kpi.label); }}
            className="crm-card crm-card-interactive group relative p-4 text-left aria-pressed:ring-2 aria-pressed:ring-brand-500"
          >
            <div className="flex items-center justify-between">
              <span className="absolute right-4 top-4 hidden rounded-xl p-2.5 sm:block" style={{color:kpi.color, background:kpi.color+'18'}}><kpi.icon size={21}/></span>
              <p className="text-[13px] font-medium text-ink-600">{kpi.label}</p>
              <ArrowUpRight className="h-3.5 w-3.5 text-ink-300 sm:hidden" />
            </div>
            {loading ? (
              <div className="skeleton mt-3 h-7 w-12" />
            ) : (
              <p className="tabular mt-2 text-[28px] font-semibold leading-none tracking-tight text-ink-900">
                {kpi.value}
              </p>
            )}
            <p className="mt-2 text-xs text-ink-500">{kpi.hint}</p>
          </button>
        ))}
      </div>

      {current && (
        <Section title={focus} action={<button className="btn btn-ghost btn-sm" onClick={() => setFocus('')} aria-label="Закрыть список"><X size={16}/></button>}>
          <div className="p-3"><input className="crm-input" placeholder="Имя, телефон, курс или номер заявки" value={query} onChange={e => setQuery(e.target.value)}/></div>
          <ul className="max-h-64 overflow-auto">
            {filtered.map(lead => <TaskRow key={lead.id} lead={lead} onOpen={() => setOpenLeadId(lead.id)} meta={statusLabel(lead.status)} />)}
          </ul>
          {!filtered.length && <EmptyRow>{query ? 'Ничего не найдено' : 'Здесь пока нет заявок'}</EmptyRow>}
        </Section>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          {/* Today */}
          <Section
            title="Задачи на сегодня"
            action={
              queueSize ? (
                <span className="count-pill">{queueSize}</span>
              ) : null
            }
          >
            {loading ? (
              <div className="space-y-2 p-4">
                <div className="skeleton h-9" />
                <div className="skeleton h-9" />
              </div>
            ) : tasks.length === 0 && newLeads.length === 0 ? (
              <EmptyRow>На сегодня всё сделано. Новые касания появятся здесь.</EmptyRow>
            ) : (
              <ul className="max-h-72 divide-y divide-[var(--color-line)] overflow-auto">
                {tasks.map((lead) => {
                  const due = dueLabel(lead.nextActionAt as string);
                  return (
                    <TaskRow
                      key={lead.id}
                      lead={lead}
                      onOpen={() => setOpenLeadId(lead.id)}
                      meta={
                        <span className={`flex items-center gap-1 ${due.overdue ? 'text-red-600 dark:text-red-400' : 'text-ink-500'}`}>
                          <BellRing className="h-3.5 w-3.5" />
                          {due.text}
                        </span>
                      }
                    />
                  );
                })}
                {newLeads
                  .map((lead) => (
                    <TaskRow
                      key={lead.id}
                      lead={lead}
                      onOpen={() => setOpenLeadId(lead.id)}
                      meta={<span className="text-ink-500">Новая заявка · {relativeTime(lead.createdAt)}</span>}
                    />
                  ))}
              </ul>
            )}
          </Section>

          {/* Recent leads */}
          <Section
            title="Последние заявки"
            action={<LinkButton onClick={() => onNavigate('leads')}>Все лиды</LinkButton>}
          >
            {loading ? (
              <div className="space-y-2 p-4">
                <div className="skeleton h-8" />
                <div className="skeleton h-8" />
                <div className="skeleton h-8" />
              </div>
            ) : recentLeads.length === 0 ? (
              <EmptyRow>Заявок пока нет.</EmptyRow>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table min-w-[640px]">
                  <thead>
                    <tr>
                      <th>Родитель</th>
                      <th>Ребёнок</th>
                      <th>Направление</th>
                      <th>Источник</th>
                      <th>Этап</th>
                      <th className="!text-right">Создана</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentLeads.map((lead) => (
                      <tr key={lead.id} className="cursor-pointer" onClick={() => setOpenLeadId(lead.id)}>
                        <td>
                          <span className="font-medium text-ink-900">{lead.parentName}</span>
                          <span className="ml-1.5 text-ink-400">#{lead.number}</span>
                        </td>
                        <td>
                          {lead.childName || '—'}
                          {lead.childAge ? <span className="text-ink-400">, {lead.childAge}</span> : null}
                        </td>
                        <td className="max-w-[180px] truncate">{lead.course?.title ?? '—'}</td>
                        <td className="text-ink-500">{sourceLabel(lead.source)}</td>
                        <td>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="status-dot" style={{ background: statusColor(lead.status) }} />
                            {statusLabel(lead.status)}
                          </span>
                        </td>
                        <td className="tabular !text-right text-ink-400">{relativeTime(lead.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Воронка заявок" action={<LinkButton onClick={() => onNavigate('leads')}>Канбан</LinkButton>}>
            <div className="space-y-3 p-4">
              {funnel.map(row => (
                <div key={row.status} className="grid grid-cols-[100px_1fr_32px] items-center gap-2 text-[13px]">
                  <span className="truncate text-ink-600">{statusLabel(row.status)}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-ink-100">
                    <div className="h-full rounded-full" style={{width: (100 * row.count / (funnelTotal || 1))+'%', background: statusColor(row.status)}} />
                  </div>
                  <strong className="text-right tabular-nums">{row.count}</strong>
                </div>
              ))}
            </div>
          </Section>
          {/* Chats */}
          <Section
            title="Диалоги"
            action={
              <div className="flex items-center gap-3">
                {convStats?.unread ? (
                  <span className="count-pill !bg-brand-600 !text-white dark:!text-ink-950">
                    {convStats.unread}
                  </span>
                ) : null}
                <LinkButton onClick={() => onNavigate('wazzup')}>Открыть</LinkButton>
              </div>
            }
          >
            {!loading && convStats ? (
              <div className="grid grid-cols-2 gap-2 border-b border-[var(--color-line)] p-3">
                <div className="flex items-center gap-2 rounded-lg bg-violet-50 px-3 py-2 text-violet-900 dark:bg-violet-950/30 dark:text-violet-100">
                  <Bot className="h-4 w-4" />
                  <span className="text-[13px]">ИИ ведёт</span>
                  <span className="tabular ml-auto font-semibold">{convStats.ai ?? 0}</span>
                </div>
                <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                  <Headset className="h-4 w-4" />
                  <span className="text-[13px]">У менеджера</span>
                  <span className="tabular ml-auto font-semibold">{convStats.manager ?? 0}</span>
                </div>
              </div>
            ) : null}
            {loading ? (
              <div className="space-y-2 p-4">
                <div className="skeleton h-10" />
                <div className="skeleton h-10" />
              </div>
            ) : recentChats.length === 0 ? (
              <EmptyRow>Диалогов пока нет.</EmptyRow>
            ) : (
              <ul className="divide-y divide-[var(--color-line)]">
                {recentChats.map((chat) => (
                  <li key={chat.id}>
                    <button
                      type="button"
                      onClick={() => onOpenChat(chat.id)}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-ink-50"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-100 text-xs font-semibold text-ink-600">
                        {(chat.client?.parentName ?? '?').slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-ink-900">
                            {chat.client?.parentName ?? 'Без имени'}
                          </span>
                          <span className="tabular shrink-0 text-[11px] text-ink-400">
                            {relativeTime(chat.lastMessageAt)}
                          </span>
                        </span>
                        <span className="flex items-center justify-between gap-2">
                          <span className={`truncate text-xs ${chat.unreadCount ? 'text-ink-800' : 'text-ink-500'}`}>
                            {chat.lastMessagePreview || 'Нет сообщений'}
                          </span>
                          {chat.unreadCount ? (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-brand-600" />
                          ) : null}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {/* Broadcasts */}
          <Section title="Рассылки" action={<LinkButton onClick={() => onNavigate('broadcasts')}>Открыть</LinkButton>}>
            {loading ? (
              <div className="p-4"><div className="skeleton h-10" /></div>
            ) : activeCampaigns.length === 0 ? (
              <div className="flex items-center gap-3 px-4 py-4 text-[13px] text-ink-500">
                <Megaphone className="h-5 w-5 text-ink-300" />
                Сейчас ничего не рассылается.
              </div>
            ) : (
              <ul className="divide-y divide-[var(--color-line)]">
                {activeCampaigns.slice(0, 4).map((item) => {
                  const done = (item.counts.PAID ?? 0) + (item.counts.CONFIRMED ?? 0) + (item.counts.DONE ?? 0);
                  const sent = item.total - (item.counts.QUEUED ?? 0) - (item.counts.REMOVED ?? 0);
                  const base = Math.max(1, item.total - (item.counts.REMOVED ?? 0));
                  return (
                    <li key={item.id}>
                      <button type="button" onClick={() => onOpenCampaign(item.id)} className="block w-full px-4 py-2.5 text-left hover:bg-ink-50">
                        <span className="flex items-center justify-between gap-2 text-[13px]">
                          <span className="truncate font-medium text-ink-900">{item.name}</span>
                          <span className="tabular shrink-0 text-xs text-ink-500">{item.kind === 'BROADCAST' ? `${sent}/${base}` : `${done}/${base} готово`}</span>
                        </span>
                        <span className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-ink-100">
                          <span className="bg-emerald-500" style={{ width: `${(done / base) * 100}%` }} />
                          <span className="bg-sky-400" style={{ width: `${(Math.max(0, sent - done) / base) * 100}%` }} />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {/* System */}
          <Section title="Состояние">
            <ul className="divide-y divide-[var(--color-line)] text-[13px]">
              {(['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'] as const).map((type) => {
                const channel = channels.find((row) => row.type === type);
                const state = channelState(channel?.state);
                return (
                  <li key={type} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <span className="text-ink-700">{CHANNEL_NAMES[type]}</span>
                    <span className="flex min-w-0 items-center gap-2 text-ink-500">
                      <span className="truncate">{channel?.accountLabel || state.text}</span>
                      <span className={`status-dot ${state.dot}`} />
                    </span>
                  </li>
                );
              })}
              <li className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="text-ink-700">ИИ-ассистент</span>
                <span className="flex min-w-0 items-center gap-2 text-ink-500">
                  <span className="truncate">
                    {aiStatus ? (aiStatus.ready ? aiStatus.model || 'готов' : aiStatus.reason || 'не настроен') : '—'}
                  </span>
                  <span className={`status-dot ${aiStatus?.ready ? 'bg-emerald-500' : 'bg-ink-300'}`} />
                </span>
              </li>
              {automationOn !== null ? (
                <li className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span className="text-ink-700">Автоматизация</span>
                  <span className="text-ink-500">{automationOn} правил включено</span>
                </li>
              ) : null}
              <li className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="text-ink-700">Клиенты в базе</span>
                <span className="tabular text-ink-500">{clientsTotal ?? '—'}</span>
              </li>
            </ul>
            {isAdmin ? (
              <div className="flex gap-2 border-t border-[var(--color-line)] p-3">
                <button type="button" onClick={() => onNavigate('ai')} className="btn btn-secondary btn-sm flex-1">
                  Настроить ИИ
                </button>
                {role === 'ADMIN' ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('integrations')}
                    className="btn btn-secondary btn-sm flex-1"
                  >
                    Каналы
                  </button>
                ) : null}
              </div>
            ) : null}
          </Section>
        </div>
      </div>

      {showQuickLead ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-[10vh]">
          <form onSubmit={onCreateQuickLead} className="crm-card w-full max-w-lg !shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--color-line)] px-5 py-3.5">
              <h2 className="crm-section-title">Новая заявка</h2>
              <button
                type="button"
                onClick={() => setShowQuickLead(false)}
                className="btn btn-ghost !h-8 !w-8 !px-0"
                aria-label="Закрыть"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 px-5 py-4 sm:grid-cols-2">
              <label className="block">
                <span className="crm-label">Имя родителя</span>
                <input
                  required
                  value={quickForm.parentName}
                  onChange={(e) => setQuickForm({ ...quickForm, parentName: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
              <label className="block">
                <span className="crm-label">Телефон</span>
                <input
                  required
                  value={quickForm.phone}
                  onChange={(e) => setQuickForm({ ...quickForm, phone: e.target.value })}
                  placeholder="+7 7__ ___ __ __"
                  className="crm-input mt-1"
                />
              </label>
              <label className="block">
                <span className="crm-label">Имя ребёнка</span>
                <input
                  required
                  value={quickForm.childName}
                  onChange={(e) => setQuickForm({ ...quickForm, childName: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
              <label className="block">
                <span className="crm-label">Возраст</span>
                <input
                  required
                  type="number"
                  min={3}
                  max={18}
                  value={quickForm.childAge}
                  onChange={(e) => setQuickForm({ ...quickForm, childAge: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
              <label className="block">
                <span className="crm-label">Филиал</span>
                <select
                  value={quickForm.branchId}
                  onChange={(e) => setQuickForm({ ...quickForm, branchId: e.target.value })}
                  className="crm-input mt-1"
                >
                  {(site?.branches ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name || b.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="crm-label">Направление</span>
                <select
                  value={quickForm.courseId}
                  onChange={(e) => setQuickForm({ ...quickForm, courseId: e.target.value })}
                  className="crm-input mt-1"
                >
                  {(site?.courses ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title || c.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className="crm-label">Комментарий</span>
                <textarea
                  rows={2}
                  value={quickForm.comment}
                  onChange={(e) => setQuickForm({ ...quickForm, comment: e.target.value })}
                  className="crm-input mt-1 resize-none"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--color-line)] px-5 py-3">
              <button type="button" onClick={() => setShowQuickLead(false)} className="btn btn-secondary">
                Отмена
              </button>
              <button type="submit" disabled={quickSaving} className="btn btn-primary">
                {quickSaving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
                Создать заявку
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {openLeadId ? (
        <LeadDrawer
          token={token}
          leadId={openLeadId}
          canAssign={role === 'ADMIN'}
          canDelete={role === 'ADMIN' || role === 'MANAGER'}
          onClose={() => setOpenLeadId(null)}
          onChanged={() => void loadData(true)}
          onDeleted={() => setOpenLeadId(null)}
        />
      ) : null}
    </div>
  );
}

function TaskRow({ lead, meta, onOpen }: { lead: Lead; meta: React.ReactNode; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-ink-50"
      >
        <span className="status-dot" style={{ background: statusColor(lead.status) }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink-900">
            {lead.parentName}
            <span className="ml-1.5 font-normal text-ink-400">
              {[lead.childName, lead.course?.title].filter(Boolean).join(' · ')}
            </span>
          </span>
        </span>
        <span className="shrink-0 text-xs">{meta}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-300" />
      </button>
    </li>
  );
}
