'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  LoaderCircle,
  Megaphone,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  campaignAction,
  completeRecipient,
  createCampaign,
  deleteBroadcastGroup,
  deleteCampaign,
  fetchBroadcastClients,
  fetchBroadcastGroup,
  fetchBroadcastGroups,
  fetchBroadcastSettings,
  fetchCampaign,
  fetchCampaigns,
  parseRecipients,
  previewBroadcast,
  removeRecipient,
  resumeBroadcastSending,
  saveBroadcastGroup,
  saveBroadcastSettings,
  type BroadcastClient,
  type BroadcastGroup,
  type BroadcastSettings,
  type CampaignDetail,
  type CampaignInput,
  type CampaignKind,
  type CampaignRecipient,
  type CampaignStatus,
  type CampaignSummary,
  type RecipientDraft,
  type RecipientStatus,
} from '@/lib/api';
import { connectRealtime } from '@/lib/realtime';
import { ConfirmDialog } from '@/components/confirm-dialog';

type Props = {
  token: string;
  role: string;
  initialCampaign?: string;
  onOpenChat: (conversationId: string) => void;
};

// --- labels -------------------------------------------------------------------------------------

const KIND: Record<CampaignKind, { label: string; short: string; icon: typeof Megaphone; tone: string }> = {
  BROADCAST: { label: 'Обычная рассылка', short: 'Рассылка', icon: Megaphone, tone: 'bg-sky-500' },
  PAYMENT: { label: 'Напоминание об оплате', short: 'Оплата', icon: Wallet, tone: 'bg-emerald-500' },
  OQU: { label: 'Напоминание OQU', short: 'OQU', icon: ClipboardCheck, tone: 'bg-violet-500' },
};

const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; cls: string }> = {
  SCHEDULED: { label: 'запланирована', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200' },
  RUNNING: { label: 'идёт', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' },
  PAUSED: { label: 'на паузе', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200' },
  COMPLETED: { label: 'завершена', cls: 'bg-ink-100 text-ink-700' },
  CANCELLED: { label: 'отменена', cls: 'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-200' },
};

const RECIPIENT_STATUS: Record<RecipientStatus, { label: string; cls: string }> = {
  QUEUED: { label: 'в очереди', cls: 'bg-ink-100 text-ink-700' },
  SENT: { label: 'отправлено', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200' },
  DELIVERED: { label: 'доставлено', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200' },
  READ: { label: 'прочитано', cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200' },
  REPLIED: { label: 'ответил', cls: 'bg-teal-100 text-teal-800 dark:bg-teal-950/40 dark:text-teal-200' },
  PAID_PENDING: { label: 'оплатил, ждёт проверки', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200' },
  PAID: { label: 'оплата получена', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' },
  CONFIRMED: { label: 'подтвердил', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' },
  MANAGER: { label: 'у менеджера', cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/40 dark:text-orange-200' },
  NO_RESPONSE: { label: 'не ответил', cls: 'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-200' },
  FAILED: { label: 'ошибка', cls: 'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-200' },
  STALE: { label: 'не отправлено: устарело', cls: 'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-200' },
  DONE: { label: 'выполнено вручную', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' },
  REMOVED: { label: 'убран из кампании', cls: 'bg-ink-100 text-ink-500' },
  OPTED_OUT: { label: 'отписался', cls: 'bg-ink-100 text-ink-500' },
};

const STATUS_ORDER: RecipientStatus[] = [
  'QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED', 'PAID_PENDING', 'PAID', 'CONFIRMED', 'MANAGER',
  'NO_RESPONSE', 'FAILED', 'STALE', 'DONE', 'REMOVED', 'OPTED_OUT',
];

const WEEKDAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const VARIABLES = ['{имя}', '{ребёнок}', '{сумма}', '{дата}', '{месяц}', '{ссылка}'];

function monthName(key: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})$/.exec(key ?? '');
  if (!match) return key ?? '';
  return `${MONTHS[Number(match[2]) - 1] ?? ''} ${match[1]}`;
}

function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split('-').map(Number) as [number, number];
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** «2026-12-25» + 1 month (the last day in shorter months). */
function shiftDate(value: string | null | undefined, months: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return value ?? null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1 + months;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(year, month, Math.min(Number(match[3]), last)));
  return date.toISOString().slice(0, 10);
}

function almatyNow(): { date: string; month: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, month: `${parts.year}-${parts.month}` };
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Almaty', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));
}

function formatDay(value: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  return match ? `${match[3]}.${match[2]}.${match[1]}` : (value ?? '');
}

function money(value: number | null | undefined): string {
  return value ? `${value.toLocaleString('ru-RU')} ₸` : '';
}

function scheduleText(campaign: Pick<CampaignSummary, 'schedule' | 'scheduleDay' | 'scheduleTime' | 'nextRunAt' | 'status'>): string {
  const time = campaign.scheduleTime ?? '10:00';
  if (campaign.schedule === 'MONTHLY') return `каждый месяц ${campaign.scheduleDay}-го в ${time}`;
  if (campaign.schedule === 'WEEKLY') return `каждую неделю, ${WEEKDAYS[(campaign.scheduleDay ?? 1) - 1]} в ${time}`;
  if (campaign.status === 'SCHEDULED' && campaign.nextRunAt) return `отправка ${formatDateTime(campaign.nextRunAt)}`;
  return '';
}

function errorText(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

// --- the panel ----------------------------------------------------------------------------------

type View =
  | { type: 'list' }
  | { type: 'wizard'; kind: CampaignKind; prefill?: Partial<CampaignInput> }
  | { type: 'campaign'; id: string }
  | { type: 'groups' };

export function BroadcastsPanel({ token, role, onOpenChat, initialCampaign }: Props) {
  const isAdmin = role === 'ADMIN';
  const [view, setView] = useState<View>(initialCampaign ? { type: 'campaign', id: initialCampaign } : { type: 'list' });
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [settings, setSettings] = useState<BroadcastSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState('');
  const [listFilter, setListFilter] = useState<'all' | 'active' | 'attention' | 'done'>('all');
  const [query, setQuery] = useState('');
  const [howOpen, setHowOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, loadedSettings] = await Promise.all([fetchCampaigns(token), fetchBroadcastSettings(token)]);
      setCampaigns(list.items);
      setSettings(loadedSettings);
      setError('');
    } catch (err) {
      setError(errorText(err, 'Не удалось загрузить рассылки'));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live updates: statuses change as messages go out and parents reply.
  useEffect(() => {
    const socket = connectRealtime(token);
    let timer: number | null = null;
    const bump = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void load();
        setRefreshKey((key) => key + 1);
      }, 800);
    };
    socket.on('broadcast.updated', bump);
    socket.on('broadcast.halted', bump);
    return () => {
      if (timer) window.clearTimeout(timer);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [token, load]);

  async function onResumeSending() {
    try {
      await resumeBroadcastSending(token);
      await load();
    } catch (err) {
      setError(errorText(err, 'Не удалось продолжить отправку'));
    }
  }

  const halted = settings?.haltedAt ? (
    <div className="mb-4 flex flex-wrap items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-100">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Отправка рассылок остановлена</p>
        <p className="mt-0.5 text-[13px]">
          {settings.haltReason || 'WhatsApp вернул несколько ошибок подряд.'} Проверьте телефон с WhatsApp
          (не заблокирован ли номер, есть ли интернет) и только потом продолжайте.
        </p>
      </div>
      {isAdmin ? (
        <button type="button" onClick={() => void onResumeSending()} className="btn btn-secondary btn-sm">
          <Play className="h-3.5 w-3.5" />
          Продолжить отправку
        </button>
      ) : null}
    </div>
  ) : null;

  const activeCampaigns = campaigns.filter((item) => ['SCHEDULED', 'RUNNING', 'PAUSED'].includes(item.status));
  const doneCampaigns = campaigns.filter((item) => !['SCHEDULED', 'RUNNING', 'PAUSED'].includes(item.status));

  const attentionCampaigns = campaigns.filter(item => attentionCount(item) > 0);
  const shown = {all: campaigns, active: activeCampaigns, done: doneCampaigns, attention: attentionCampaigns}[listFilter]
    .filter(item => [item.name, KIND[item.kind].label, CAMPAIGN_STATUS[item.status].label].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const sent = settings?.sentToday ?? 0;
  if (view.type === 'wizard') {
    return (
      <div className="mx-auto max-w-4xl">
        {halted}
        <CampaignWizard
          token={token}
          kind={view.kind}
          prefill={view.prefill}
          settings={settings}
          onCancel={() => setView({ type: 'list' })}
          onCreated={(id, note) => {
            void load();
            setNotice(note);
            setView({ type: 'campaign', id });
          }}
        />
      </div>
    );
  }

  if (view.type === 'campaign') {
    return (
      <div className="mx-auto max-w-6xl">
        {halted}
        {notice ? (
          <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100">
            <p>{notice}</p>
            <button type="button" aria-label="Скрыть" onClick={() => setNotice('')}><X className="h-4 w-4" /></button>
          </div>
        ) : null}
        <CampaignView
          token={token}
          id={view.id}
          isAdmin={isAdmin}
          refreshKey={refreshKey}
          onBack={() => {
            void load();
            setView({ type: 'list' });
          }}
          onOpenChat={onOpenChat}
          onCopy={(prefill, kind) => setView({ type: 'wizard', kind, prefill })}
        />
      </div>
    );
  }

  if (view.type === 'groups') {
    return (
      <div className="mx-auto max-w-4xl">
        <GroupsView token={token} isAdmin={isAdmin} onBack={() => setView({ type: 'list' })} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Рассылки</h1>
          <p className="mt-1 text-sm text-ink-500">
            Выберите формат сообщения для WhatsApp. Ответы родителей появятся в чатах.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setView({ type: 'groups' })} className="btn btn-secondary btn-sm">
            <Users className="h-3.5 w-3.5" />
            Группы
          </button>
          <button type="button" onClick={() => setSettingsOpen(true)} className="btn btn-secondary btn-sm">
            <ShieldCheck className="h-3.5 w-3.5" />
            Защита номера
          </button>
          <button type="button" onClick={() => void load()} className="btn btn-ghost btn-sm" aria-label="Обновить">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {halted}

      {isAdmin ? (
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          {(Object.keys(KIND) as CampaignKind[]).map((kind) => {
            const Icon = KIND[kind].icon;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => setView({ type: 'wizard', kind })}
                data-kind={kind} className="campaign-tile crm-card relative flex items-start gap-3 p-5 text-left transition hover:shadow-md sm:flex-col"
              >
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${KIND[kind].tone}`}>
                  <Icon className="h-5 w-5" />
                </span>
                <span>
                  <span className="mb-1 block pr-4 text-base font-semibold text-ink-900">{KIND[kind].label}</span>
                  <span className="block pr-2 text-[13px] text-ink-600">
                    {kind === 'BROADCAST'
                      ? 'Новости, расписание или приглашение. Один раз или по графику.'
                      : kind === 'PAYMENT'
                        ? 'ИИ укажет сумму и срок оплаты. Вам останется проверить чек.'
                        : 'ИИ попросит подтвердить табель за выбранный месяц.'}
                  </span>
                </span>
                <Plus className="absolute right-4 top-4 h-5 w-5 text-ink-500" />
              </button>
            );
          })}
        </div>
      ) : (
        <p className="mb-4 rounded-lg bg-ink-50 p-3 text-[13px] text-ink-600">
          Запускают рассылки администраторы. Вы можете смотреть статусы, отмечать «Оплата получена» и «Выполнено вручную».
        </p>
      )}

      {settings ? (
        <div className="crm-card mb-3 grid items-center gap-4 px-5 py-4 text-[13px] sm:grid-cols-[2fr_1fr_1fr]">
          <div>
            <div className="mb-2 flex justify-between gap-2"><span>Отправлено сегодня</span><strong>{sent} из {settings.dailyLimit}</strong></div>
            <div className="h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full bg-brand-600" style={{width: Math.min(100, sent * 100 / Math.max(1, settings.dailyLimit))+'%'}}/></div>
          </div>
          <div className="sm:pl-5"><p className="text-xs text-ink-500">Часы отправки · Алматы</p><strong>{settings.windowStartHour}:00 – {settings.windowEndHour}:00</strong></div>
          <div><p className="text-xs text-ink-500">Между сообщениями</p><strong>{settings.minDelaySeconds}–{settings.maxDelaySeconds} с</strong></div>
        </div>
      ) : null}

      <div className="mb-4 rounded-xl border border-[var(--color-line)] bg-card">
        <button type="button" onClick={() => setHowOpen((value) => !value)} className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[13px] font-medium text-ink-700">
          Как это работает?
          <span className="text-ink-400">{howOpen ? 'скрыть' : 'показать'}</span>
        </button>
        {howOpen ? (
          <ol className="grid gap-3 border-t border-[var(--color-line)] p-4 text-[13px] text-ink-600 sm:grid-cols-4">
            {[
              ['1. Кому', 'Вставьте номера столбиком, выберите клиентов или сохранённую группу.'],
              ['2. Что', 'Обычная рассылка — ваш текст. Оплата и OQU — ИИ сам пишет каждому вежливое личное сообщение.'],
              ['3. Когда', 'Сразу или по расписанию. Сообщения уходят по очереди в часы отправки с учётом дневного лимита.'],
              ['4. Ответы', 'Приходят в «Чаты». «Оплатил» / «подписал» — статус меняется сам, напоминания прекращаются.'],
            ].map(([title, text]) => (
              <li key={title} className="list-none">
                <p className="font-semibold text-ink-900">{title}</p>
                <p className="mt-0.5">{text}</p>
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      {error ? <p className="mb-3 text-sm text-red-600">{error}</p> : null}

      {loading ? (
        <div className="flex justify-center py-16 text-ink-500">
          <LoaderCircle className="h-6 w-6 animate-spin" />
        </div>
      ) : campaigns.length === 0 ? (
        <div className="crm-card p-10 text-center text-sm text-ink-500">
          <Megaphone className="mx-auto mb-3 h-8 w-8 text-ink-300" />
          Пока нет ни одной рассылки. Нажмите одну из кнопок выше — мастер проведёт по шагам.
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="w-full pb-1 pt-2 text-lg font-semibold">Кампании</h2>
            <div className="segmented flex-wrap">
              {([['all', `Все · ${campaigns.length}`], ['attention', `Нужна проверка · ${attentionCampaigns.length}`], ['active', `Активные · ${activeCampaigns.length}`], ['done', `Завершённые · ${doneCampaigns.length}`]] as const).map(([id, label]) => (
                <button key={id} type="button" data-active={listFilter === id} onClick={() => setListFilter(id)}>
                  {label}
                </button>
              ))}
            </div>
            <input type="search" aria-label="Поиск кампаний" placeholder="Название, тип или статус" className="crm-input sm:!w-64" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
          <div className="space-y-2">
            {shown.map((campaign) => (
              <CampaignRow key={campaign.id} campaign={campaign} onOpen={() => setView({ type: 'campaign', id: campaign.id })} />
            ))}
            {shown.length === 0 ? (
              <p className="crm-card p-6 text-center text-sm text-ink-500">
                {query ? 'Кампании не найдены.' : listFilter === 'attention' ? 'Все проверки завершены.' : listFilter === 'active' ? 'Сейчас ничего не отправляется.' : 'Завершённых рассылок пока нет.'}
                <button className="btn btn-ghost btn-sm ml-2" onClick={() => { setQuery(''); setListFilter('all'); }}>Показать все</button>
              </p>
            ) : null}
          </div>
        </>
      )}

      {settingsOpen && settings ? (
        <SettingsDialog
          token={token}
          settings={settings}
          canWrite={isAdmin}
          onClose={() => setSettingsOpen(false)}
          onSaved={(saved) => {
            setSettings((prev) => ({ ...(prev ?? saved), ...saved }));
            setSettingsOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function summaryLine(counts: CampaignSummary['counts'], kind: CampaignKind): string {
  const n = (status: RecipientStatus) => counts[status] ?? 0;
  const sent = n('SENT') + n('DELIVERED') + n('READ');
  const parts = [
    n('QUEUED') ? `в очереди ${n('QUEUED')}` : '',
    sent ? `отправлено ${sent}` : '',
    n('REPLIED') ? `ответили ${n('REPLIED')}` : '',
    kind === 'PAYMENT' && n('PAID_PENDING') ? `ждут проверки ${n('PAID_PENDING')}` : '',
    kind === 'PAYMENT' && n('PAID') ? `оплатили ${n('PAID')}` : '',
    kind === 'OQU' && n('CONFIRMED') ? `подтвердили ${n('CONFIRMED')}` : '',
    n('DONE') ? `вручную ${n('DONE')}` : '',
    n('MANAGER') ? `у менеджера ${n('MANAGER')}` : '',
    n('NO_RESPONSE') ? `не ответили ${n('NO_RESPONSE')}` : '',
    n('FAILED') + n('STALE') ? `ошибки ${n('FAILED') + n('STALE')}` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

/** Green — done (оплатил / подтвердил / вручную), blue — sent and waiting, amber — needs a person, red — errors. */
function CampaignProgress({ campaign }: { campaign: CampaignSummary }) {
  const n = (status: RecipientStatus) => campaign.counts[status] ?? 0;
  const total = Math.max(1, campaign.total - n('REMOVED') - n('OPTED_OUT'));
  const parts = [
    { value: n('PAID') + n('CONFIRMED') + n('DONE') + (campaign.kind === 'BROADCAST' ? n('SENT') + n('DELIVERED') + n('READ') + n('REPLIED') : 0), cls: 'bg-emerald-500' },
    { value: campaign.kind === 'BROADCAST' ? 0 : n('SENT') + n('DELIVERED') + n('READ') + n('REPLIED'), cls: 'bg-sky-400' },
    { value: n('PAID_PENDING') + n('MANAGER') + n('NO_RESPONSE'), cls: 'bg-amber-400' },
    { value: n('FAILED') + n('STALE'), cls: 'bg-red-400' },
  ];
  return (
    <span className="mt-1.5 flex h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-ink-100">
      {parts.map((part, index) => part.value ? (
        <span key={index} className={part.cls} style={{ width: `${(part.value / total) * 100}%` }} />
      ) : null)}
    </span>
  );
}

function attentionCount({ counts }: CampaignSummary) {
  return (counts.PAID_PENDING ?? 0) + (counts.NO_RESPONSE ?? 0) + (counts.MANAGER ?? 0) + (counts.FAILED ?? 0) + (counts.STALE ?? 0);
}

function CampaignRow({ campaign, onOpen }: { campaign: CampaignSummary; onOpen: () => void }) {
  const Icon = KIND[campaign.kind].icon;
  const status = CAMPAIGN_STATUS[campaign.status];
  const attention = attentionCount(campaign);
  return (
    <button type="button" onClick={onOpen} className="crm-card flex w-full items-center gap-3 p-3.5 text-left transition hover:shadow-md">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white ${KIND[campaign.kind].tone}`}>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-ink-900">{campaign.name}</span>
          <span className={`badge ${status.cls}`}>{status.label}</span>
          {attention ? (
            <span className="badge bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              требуют внимания: {attention}
            </span>
          ) : null}
        </span>
        <CampaignProgress campaign={campaign} />
        <span className="mt-0.5 block truncate text-xs text-ink-500">
          {KIND[campaign.kind].short} · получателей {campaign.total}
          {summaryLine(campaign.counts, campaign.kind) ? ` · ${summaryLine(campaign.counts, campaign.kind)}` : ''}
          {scheduleText(campaign) ? ` · ${scheduleText(campaign)}` : ''}
        </span>
      </span>
    </button>
  );
}

// --- recipients editor --------------------------------------------------------------------------

function RecipientsEditor({
  token,
  kind,
  recipients,
  onChange,
}: {
  token: string;
  kind: CampaignKind;
  recipients: RecipientDraft[];
  onChange: (next: RecipientDraft[]) => void;
}) {
  const [source, setSource] = useState<'paste' | 'clients' | 'group'>('paste');
  const [text, setText] = useState('');
  const [checking, setChecking] = useState(false);
  const [invalid, setInvalid] = useState<Array<{ line: string; reason: string }>>([]);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [groups, setGroups] = useState<BroadcastGroup[] | null>(null);
  const [clients, setClients] = useState<BroadcastClient[] | null>(null);
  const [clientSearch, setClientSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const merge = useCallback((incoming: RecipientDraft[]) => {
    const byPhone = new Map(recipients.map((item) => [item.phone, item]));
    let added = 0;
    for (const item of incoming) {
      if (byPhone.has(item.phone)) continue;
      byPhone.set(item.phone, item);
      added += 1;
    }
    onChange([...byPhone.values()]);
    return added;
  }, [recipients, onChange]);

  async function checkPasted() {
    if (!text.trim()) return;
    setChecking(true);
    setError('');
    try {
      const parsed = await parseRecipients(token, text);
      const added = merge(parsed.valid);
      setInvalid(parsed.invalid);
      setInfo(
        `Добавлено ${added}${parsed.duplicates ? ` · повторов убрано ${parsed.duplicates}` : ''}${
          parsed.valid.length - added > 0 ? ` · уже в списке ${parsed.valid.length - added}` : ''
        }${parsed.invalid.length ? ` · неверных строк ${parsed.invalid.length}` : ''}`,
      );
      if (!parsed.invalid.length) setText('');
      else setText(parsed.invalid.map((item) => item.line).join('\n'));
    } catch (err) {
      setError(errorText(err, 'Не удалось проверить номера'));
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (source === 'group' && groups === null) {
      void fetchBroadcastGroups(token).then((data) => setGroups(data.items)).catch(() => setGroups([]));
    }
  }, [source, groups, token]);

  useEffect(() => {
    if (source !== 'clients') return;
    const timer = window.setTimeout(() => {
      void fetchBroadcastClients(token, clientSearch).then((data) => setClients(data.items)).catch(() => setClients([]));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [source, clientSearch, token]);

  async function addGroup(id: string) {
    try {
      const group = await fetchBroadcastGroup(token, id);
      const added = merge(group.members);
      setInfo(`Из группы «${group.name}» добавлено ${added}`);
    } catch (err) {
      setError(errorText(err, 'Не удалось загрузить группу'));
    }
  }

  function addClients() {
    const chosen = (clients ?? []).filter((client) => picked.has(client.id));
    const added = merge(chosen.map((client) => ({
      phone: client.phone.startsWith('+') ? client.phone : `+${client.phone.replace(/\D/g, '')}`,
      parentName: client.parentName,
      childName: client.childName,
      amount: client.monthlyFee,
      clientId: client.id,
      optOut: client.broadcastOptOut,
    })));
    setPicked(new Set());
    setInfo(`Добавлено клиентов: ${added}`);
  }

  function update(index: number, patch: Partial<RecipientDraft>) {
    onChange(recipients.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  const showAmount = kind !== 'OQU';
  const showDate = kind === 'BROADCAST';

  return (
    <div>
      <div className="segmented mb-3" role="tablist">
        {([
          ['paste', 'Вставить номера'],
          ['clients', 'Из клиентов CRM'],
          ['group', 'Группа'],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" data-active={source === id} onClick={() => setSource(id)}>
            {label}
          </button>
        ))}
      </div>

      {source === 'paste' ? (
        <div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            className="crm-input min-h-[120px] font-mono text-[13px]"
            placeholder={
              kind === 'PAYMENT'
                ? '+7 701 123 45 67, Айгуль, Ерлан Сериков, 20000\n87021234567, Данияр'
                : '+7 701 123 45 67, Айгуль, Ерлан Сериков\n87021234567'
            }
          />
          <p className="mt-1 text-[11px] text-ink-500">
            Одна строка — один номер. Через запятую можно добавить имя родителя и ФИО ребёнка
            {kind === 'PAYMENT' ? ', а также сумму' : ''}.
          </p>
          <button type="button" disabled={checking || !text.trim()} onClick={() => void checkPasted()} className="btn btn-secondary btn-sm mt-2">
            {checking ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Проверить и добавить
          </button>
        </div>
      ) : null}

      {source === 'clients' ? (
        <div>
          <input
            value={clientSearch}
            onChange={(e) => setClientSearch(e.target.value)}
            placeholder="Поиск: имя, телефон, ребёнок, направление"
            className="crm-input"
          />
          <div className="mt-2 max-h-60 overflow-y-auto rounded-lg border border-[var(--color-line)]">
            {clients === null ? (
              <div className="flex justify-center p-4"><LoaderCircle className="h-4 w-4 animate-spin text-ink-400" /></div>
            ) : clients.length === 0 ? (
              <p className="p-3 text-sm text-ink-500">Никого не нашли</p>
            ) : clients.map((client) => (
              <label key={client.id} className="flex cursor-pointer items-center gap-2 border-b border-[var(--color-line)] px-3 py-2 text-sm last:border-0 hover:bg-ink-50">
                <input
                  type="checkbox"
                  checked={picked.has(client.id)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(client.id);
                    else next.delete(client.id);
                    setPicked(next);
                  }}
                />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium text-ink-900">{client.parentName}</span>
                  <span className="text-ink-500"> · {client.phone}</span>
                  {client.childName ? <span className="text-ink-500"> · {client.childName}</span> : null}
                  {client.direction ? <span className="text-ink-400"> · {client.direction}</span> : null}
                </span>
                {client.broadcastOptOut ? <span className="badge bg-ink-100 text-ink-500">отписан</span> : null}
              </label>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={!picked.size} onClick={addClients} className="btn btn-secondary btn-sm">
              <Plus className="h-3.5 w-3.5" />
              Добавить выбранных ({picked.size})
            </button>
            {clients?.length ? (
              <button type="button" onClick={() => setPicked(new Set(clients.map((client) => client.id)))} className="btn btn-ghost btn-sm">
                Выбрать всех
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {source === 'group' ? (
        <div className="flex flex-wrap gap-2">
          {groups === null ? (
            <LoaderCircle className="h-4 w-4 animate-spin text-ink-400" />
          ) : groups.length === 0 ? (
            <p className="text-sm text-ink-500">Сохранённых групп пока нет — их можно создать в разделе «Группы».</p>
          ) : groups.map((group) => (
            <button key={group.id} type="button" onClick={() => void addGroup(group.id)} className="chip">
              <Users className="h-3.5 w-3.5" />
              {group.name} · {group.memberCount}
            </button>
          ))}
        </div>
      ) : null}

      {info ? <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">{info}</p> : null}
      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
      {invalid.length ? (
        <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
          <p className="font-semibold">Неверные строки (исправьте и нажмите «Проверить» снова):</p>
          <ul className="mt-1 space-y-0.5">
            {invalid.slice(0, 20).map((item, index) => (
              <li key={`${item.line}-${index}`}>{item.line} — {item.reason}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {recipients.length ? (
        <div className="mt-3 overflow-x-auto rounded-lg border border-[var(--color-line)]">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-ink-50 text-[11px] uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-2.5 py-2">Телефон</th>
                <th className="px-2.5 py-2">Родитель</th>
                <th className="px-2.5 py-2">Ребёнок</th>
                {showAmount ? <th className="px-2.5 py-2">Сумма, ₸</th> : null}
                {showDate ? <th className="px-2.5 py-2">Дата</th> : null}
                <th className="w-8 px-2.5 py-2" />
              </tr>
            </thead>
            <tbody>
              {recipients.map((item, index) => (
                <tr key={item.phone} className="border-t border-[var(--color-line)]">
                  <td className="whitespace-nowrap px-2.5 py-1.5 font-medium text-ink-800">
                    {item.phone}
                    {item.optOut ? <span className="badge ml-1 bg-ink-100 text-ink-500">отписан</span> : null}
                  </td>
                  <td className="px-1.5 py-1">
                    <input value={item.parentName ?? ''} onChange={(e) => update(index, { parentName: e.target.value })} className="crm-input h-8 py-1 text-[13px]" />
                  </td>
                  <td className="px-1.5 py-1">
                    <input value={item.childName ?? ''} onChange={(e) => update(index, { childName: e.target.value })} className="crm-input h-8 py-1 text-[13px]" />
                  </td>
                  {showAmount ? (
                    <td className="px-1.5 py-1">
                      <input
                        value={item.amount ?? ''}
                        inputMode="numeric"
                        onChange={(e) => {
                          const value = e.target.value.replace(/\D/g, '');
                          update(index, { amount: value ? Number(value) : null });
                        }}
                        className="crm-input h-8 w-24 py-1 text-[13px]"
                        placeholder="общая"
                      />
                    </td>
                  ) : null}
                  {showDate ? (
                    <td className="px-1.5 py-1">
                      <input type="date" value={item.date ?? ''} onChange={(e) => update(index, { date: e.target.value || null })} className="crm-input h-8 py-1 text-[13px]" />
                    </td>
                  ) : null}
                  <td className="px-1.5 py-1">
                    <button
                      type="button"
                      aria-label="Убрать"
                      onClick={() => onChange(recipients.filter((_, i) => i !== index))}
                      className="rounded p-1 text-ink-400 hover:text-red-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="mt-2 flex items-center justify-between text-xs text-ink-500">
        <span>Получателей: {recipients.length}{recipients.some((item) => item.optOut) ? ` (отписанным не отправим)` : ''}</span>
        {recipients.length ? (
          <button type="button" onClick={() => onChange([])} className="text-red-600 hover:underline">
            Очистить список
          </button>
        ) : null}
      </div>
    </div>
  );
}

// --- wizard -------------------------------------------------------------------------------------

function defaultName(kind: CampaignKind, month: string) {
  if (kind === 'PAYMENT') return `Оплата за ${monthName(month)}`;
  if (kind === 'OQU') return `Табель OQU — ${monthName(month)}`;
  return `Рассылка ${formatDay(almatyNow().date)}`;
}

function CampaignWizard({
  token,
  kind,
  prefill,
  settings,
  onCancel,
  onCreated,
}: {
  token: string;
  kind: CampaignKind;
  prefill?: Partial<CampaignInput>;
  settings: BroadcastSettings | null;
  onCancel: () => void;
  onCreated: (id: string, note: string) => void;
}) {
  const now = almatyNow();
  const defaultMonth = kind === 'OQU' ? shiftMonth(now.month, -1) : now.month;
  const [name, setName] = useState(prefill?.name ?? defaultName(kind, prefill?.month ?? defaultMonth));
  const [recipients, setRecipients] = useState<RecipientDraft[]>(prefill?.recipients ?? []);
  const [template, setTemplate] = useState(prefill?.template ?? 'Здравствуйте, {имя}! ');
  const [amount, setAmount] = useState(prefill?.amount ? String(prefill.amount) : '');
  const [dueDate, setDueDate] = useState(prefill?.dueDate ?? '');
  const [month, setMonth] = useState(prefill?.month ?? defaultMonth);
  const [link, setLink] = useState(prefill?.link ?? '');
  const [schedule, setSchedule] = useState<CampaignInput['schedule']>(prefill?.schedule ?? 'NOW');
  const [scheduleDate, setScheduleDate] = useState(now.date);
  const [scheduleTime, setScheduleTime] = useState('10:00');
  const [scheduleDay, setScheduleDay] = useState(1);
  const [interval, setInterval] = useState(String(Math.max(12, prefill?.reminderIntervalHours ?? settings?.reminderIntervalHours ?? 48)));
  const [maxReminders, setMaxReminders] = useState(String(Math.min(3, prefill?.maxReminders ?? settings?.maxReminders ?? 2)));
  const [saveGroup, setSaveGroup] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewLanguage, setPreviewLanguage] = useState<'RU' | 'KK'>('RU');
  const [preview, setPreview] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const templateRef = useRef<HTMLTextAreaElement>(null);

  const sendable = recipients.filter((item) => !item.optOut);
  const previewRecipient = recipients[Math.min(previewIndex, Math.max(recipients.length - 1, 0))];

  const input = useMemo((): CampaignInput => ({
    kind,
    name: name.trim(),
    template: kind === 'BROADCAST' ? template : '',
    amount: amount ? Number(amount.replace(/\D/g, '')) : null,
    dueDate: dueDate || null,
    month: kind === 'PAYMENT' ? (month || null) : month || null,
    link: link.trim() || null,
    schedule,
    scheduleDate: schedule === 'ONCE' ? scheduleDate : null,
    scheduleTime: schedule === 'NOW' ? null : scheduleTime,
    scheduleDay: schedule === 'MONTHLY' || schedule === 'WEEKLY' ? scheduleDay : null,
    reminderIntervalHours: kind === 'BROADCAST' ? null : Number(interval) || 48,
    maxReminders: kind === 'BROADCAST' ? null : Math.min(Math.max(Number(maxReminders) || 0, 0), 3),
    recipients: recipients.map(({ optOut: _optOut, ...item }) => item),
    saveAsGroup: saveGroup && groupName.trim() ? groupName.trim() : null,
    sourceCampaignId: prefill?.sourceCampaignId ?? null,
  }), [kind, name, template, amount, dueDate, month, link, schedule, scheduleDate, scheduleTime, scheduleDay,
    interval, maxReminders, recipients, saveGroup, groupName, prefill?.sourceCampaignId]);

  const previewVersion = useRef(0);
  const [previewError, setPreviewError] = useState('');
  // Plain broadcasts: live preview (template filled in for the chosen person).
  useEffect(() => {
    const version = ++previewVersion.current;
    setPreview('');
    setPreviewError('');
    if (kind !== 'BROADCAST' || !template.trim()) return;
    const timer = window.setTimeout(() => {
      void previewBroadcast(token, {
        kind,
        template,
        amount: input.amount,
        dueDate: input.dueDate,
        month: input.month,
        link: input.link,
        recipient: previewRecipient,
      }).then(data => { if (version === previewVersion.current) setPreview(data.text); })
        .catch(() => { if (version === previewVersion.current) setPreviewError('Предпросмотр недоступен. Проверьте текст и получателя.'); });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [kind, template, input.amount, input.dueDate, input.month, input.link, previewRecipient, previewLanguage, token]);

  async function aiSample() {
    const version = ++previewVersion.current;
    setPreviewLoading(true);
    try {
      const data = await previewBroadcast(token, {
        kind,
        amount: input.amount,
        dueDate: input.dueDate,
        month: input.month,
        language: previewLanguage,
        recipient: previewRecipient,
      });
      if (version === previewVersion.current) setPreview(data.text);
    } catch (err) {
      setError(errorText(err, 'Не удалось получить пример'));
    } finally {
      setPreviewLoading(false);
    }
  }

  function insertVariable(variable: string) {
    const area = templateRef.current;
    if (!area) {
      setTemplate((value) => `${value}${variable}`);
      return;
    }
    const start = area.selectionStart ?? template.length;
    const end = area.selectionEnd ?? template.length;
    const next = `${template.slice(0, start)}${variable}${template.slice(end)}`;
    setTemplate(next);
    window.requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(start + variable.length, start + variable.length);
    });
  }

  function validate(): string | null {
    if (!name.trim()) return 'Введите название';
    if (!sendable.length) return 'Добавьте хотя бы одного получателя';
    if (kind === 'BROADCAST' && !template.replace(/\{[^}]*\}/g, '').trim()) return 'Напишите текст сообщения';
    if (kind === 'BROADCAST') {
      const keys = Array.from(template.matchAll(/\{\s*([^{}\s]+)\s*\}/gu), match => match[1].toLowerCase());
      const uses = (...names: string[]) => names.some(key => keys.includes(key));
      if (uses('дата', 'date') && !dueDate && sendable.some(item => !item.date)) return 'Заполните дату для всех получателей или уберите {дата}';
      if (uses('сумма', 'amount') && !input.amount && sendable.some(item => !item.amount)) return 'Заполните сумму для всех получателей или уберите {сумма}';
      if (uses('ссылка', 'link') && !input.link) return 'Добавьте ссылку или уберите {ссылка}';
      if (uses('месяц', 'month') && !month) return 'Выберите месяц или уберите {месяц}';
      if (uses('ребёнок', 'ребенок', 'child') && sendable.some(item => !item.childName?.trim())) return 'Укажите имя ребёнка у каждого получателя или уберите {ребёнок}';
    }
    if (kind === 'PAYMENT') {
      if (!dueDate) return 'Укажите срок оплаты';
      if (!input.amount && recipients.some((item) => !item.amount)) return 'Укажите общую сумму или сумму у каждого получателя';
    }
    if (kind === 'OQU' && !month) return 'Выберите месяц';
    if (saveGroup && !groupName.trim()) return 'Введите название группы';
    if (schedule !== 'NOW' && !scheduleTime) return 'Укажите время отправки';
    if (schedule === 'ONCE' && scheduleDate && Date.parse(scheduleDate+'T'+scheduleTime+':00+05:00') <= Date.now()) return 'Выберите будущее время отправки по Алматы';
    if (schedule === 'ONCE' && !scheduleDate) return 'Укажите дату отправки';
    return null;
  }

  function onSubmit() {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    setConfirmOpen(true);
  }

  async function submit() {
    const problem = validate();
    if (problem) { setConfirmOpen(false); setError(problem); return; }
    setSubmitting(true);
    try {
      const created = await createCampaign(token, input);
      setConfirmOpen(false);
      onCreated(
        created.id,
        created.skipped
          ? `${created.skipped} ${plural(created.skipped, 'номер уже ждёт', 'номера уже ждут', 'номеров уже ждут')} в другой активной кампании — им второе напоминание не отправим.`
          : '',
      );
    } catch (err) {
      setError(errorText(err, 'Не удалось создать'));
      setConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  }

  const Icon = KIND[kind].icon;
  const timing = schedule === 'NOW' ? 'В ближайшее доступное время' :
    schedule === 'ONCE' ? scheduleDate.split('-').reverse().join('.') + ' в ' + scheduleTime :
    schedule === 'WEEKLY' ? 'Каждую неделю · ' + WEEKDAYS[scheduleDay - 1] + ' в ' + scheduleTime :
    'Каждый месяц · ' + scheduleDay + '-го в ' + scheduleTime;
  const confirmText = schedule === 'NOW'
    ? `Отправить ${sendable.length} ${plural(sendable.length, 'сообщение', 'сообщения', 'сообщений')}? Сообщения уйдут по очереди с паузой ${settings?.minDelaySeconds ?? 20}–${settings?.maxDelaySeconds ?? 60} с, только с ${settings?.windowStartHour ?? 9}:00 до ${settings?.windowEndHour ?? 21}:00, не больше ${settings?.dailyLimit ?? 100} в день.`
    : `Запланировать ${sendable.length} ${plural(sendable.length, 'сообщение', 'сообщения', 'сообщений')}?`;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onCancel} className="btn btn-ghost btn-sm" aria-label="Назад">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <span className={`flex h-9 w-9 items-center justify-center rounded-lg text-white ${KIND[kind].tone}`}>
          <Icon className="h-4 w-4" />
        </span>
        <div>
          <h1 className="text-lg font-bold text-ink-900">{KIND[kind].label}</h1>
          <p className="text-xs text-ink-500">
            {kind === 'PAYMENT'
              ? 'ИИ напишет каждому личное сообщение на языке родителя, примет ответ «оплатил» и попросит чек.'
              : kind === 'OQU'
                ? 'ИИ попросит подтвердить табель на OQU Qosymsha и ответит на вопросы по вашей инструкции.'
                : 'Один шаблон, переменные подставятся для каждого.'}
          </p>
        </div>
      </div>

      <section className="crm-card space-y-3 p-4">
        <label className="block text-xs font-medium text-ink-600">
          Название (видно только в CRM)
          <input value={name} onChange={(e) => setName(e.target.value)} className="crm-input mt-1" />
        </label>
      </section>

      <section className="crm-card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">1. Получатели</h2>
        <RecipientsEditor token={token} kind={kind} recipients={recipients} onChange={setRecipients} />
        <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={saveGroup} onChange={(e) => setSaveGroup(e.target.checked)} />
          Сохранить список как группу
          {saveGroup ? (
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Например: Группа английский 1"
              className="crm-input h-8 max-w-xs py-1 text-[13px]"
            />
          ) : null}
        </label>
      </section>

      <section className="crm-card space-y-3 p-4">
        <h2 className="text-sm font-semibold text-ink-900">2. {kind === 'BROADCAST' ? 'Текст сообщения' : 'Что напомнить'}</h2>
        {kind === 'BROADCAST' ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {VARIABLES.map((variable) => (
                <button key={variable} type="button" onClick={() => insertVariable(variable)} className="chip">
                  {variable}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
              Быстрый шаблон
              {[
                ['Занятие', 'Здравствуйте, {имя}! Напоминаем о занятии {дата}. Подскажите, получится прийти?'],
                ['Расписание', 'Здравствуйте, {имя}! Отправляем расписание на {месяц}. Посмотреть его можно по ссылке {ссылка}'],
                ['Обратная связь', 'Здравствуйте, {имя}! Как прошли занятия? Будем рады узнать, что понравилось и что можно улучшить.'],
              ].map(([title, body]) => <button key={title} type="button" className="chip" onClick={() => setTemplate(prev => prev.trim() === 'Здравствуйте, {имя}!' || !prev.trim() ? body : prev + '\n' + body)}>{title}</button>)}
            </div>
            <textarea
              ref={templateRef}
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              rows={5}
              className="crm-input min-h-[120px]"
            />
            <p className="text-[11px] text-ink-500">
              Значения для всех (у получателя в таблице можно указать своё: сумму и дату).
            </p>
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="block text-xs font-medium text-ink-600">
                {'{сумма}'}, ₸
                <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className="crm-input mt-1" />
              </label>
              <label className="block text-xs font-medium text-ink-600">
                {'{дата}'}
                <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="crm-input mt-1" />
              </label>
              <label className="block text-xs font-medium text-ink-600">
                {'{месяц}'}
                <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="crm-input mt-1" />
              </label>
              <label className="block text-xs font-medium text-ink-600">
                {'{ссылка}'}
                <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" className="crm-input mt-1" />
              </label>
            </div>
          </>
        ) : null}
        {kind === 'PAYMENT' ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-xs font-medium text-ink-600">
              Сумма для всех, ₸
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
                inputMode="numeric"
                placeholder="или у каждого своя"
                className="crm-input mt-1"
              />
            </label>
            <label className="block text-xs font-medium text-ink-600">
              Оплатить до
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="crm-input mt-1" />
            </label>
            <label className="block text-xs font-medium text-ink-600">
              За месяц
              <input
                type="month"
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  if (!prefill?.name) setName(defaultName(kind, e.target.value));
                }}
                className="crm-input mt-1"
              />
            </label>
          </div>
        ) : null}
        {kind === 'OQU' ? (
          <label className="block max-w-xs text-xs font-medium text-ink-600">
            Месяц табеля
            <input
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                if (!prefill?.name) setName(defaultName(kind, e.target.value));
              }}
              className="crm-input mt-1"
            />
          </label>
        ) : null}
        {kind !== 'BROADCAST' ? (
          <div className="space-y-3 rounded-lg bg-ink-50 p-3">
            <div>
              <p className="mb-1.5 text-xs font-medium text-ink-600">Если родитель не ответил, напомнить ещё раз через</p>
              <div className="flex flex-wrap gap-1.5">
                {[[24, '1 день'], [48, '2 дня'], [72, '3 дня'], [168, 'неделю']].map(([hours, label]) => (
                  <button key={hours} type="button" data-active={Number(interval) === hours} onClick={() => setInterval(String(hours))} className="chip">
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-xs font-medium text-ink-600">Сколько раз напомнить повторно</p>
              <div className="flex flex-wrap gap-1.5">
                {[[0, 'не напоминать'], [1, '1 раз'], [2, '2 раза'], [3, '3 раза']].map(([count, label]) => (
                  <button key={count} type="button" data-active={Number(maxReminders) === count} onClick={() => setMaxReminders(String(count))} className="chip">
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[12px] leading-relaxed text-ink-600">
              {Number(maxReminders) > 0
                ? `Если родитель молчит, ИИ мягко напомнит ещё ${maxReminders} ${plural(Number(maxReminders), 'раз', 'раза', 'раз')}: ${Array.from({ length: Number(maxReminders) }, (_, i) => `через ${reminderGap(Number(interval) * (i + 1))}`).join(', ')}. Потом статус станет «не ответил».`
                : 'Повторных напоминаний не будет: если родитель молчит, статус станет «не ответил».'}{' '}
              Как только родитель ответит «{kind === 'PAYMENT' ? 'оплатил' : 'подписал'}», напоминания прекратятся — во всех кампаниях сразу.
            </p>
          </div>
        ) : null}
      </section>

      <section className="crm-card space-y-3 p-4">
        <h2 className="text-sm font-semibold text-ink-900">3. Предпросмотр</h2>
        {recipients.length ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={Math.min(previewIndex, recipients.length - 1)}
              onChange={(e) => setPreviewIndex(Number(e.target.value))}
              className="crm-input h-9 max-w-xs py-1"
            >
              {recipients.map((item, index) => (
                <option key={item.phone} value={index}>
                  {item.parentName || item.phone}
                  {item.childName ? ` (${item.childName})` : ''}
                </option>
              ))}
            </select>
            {kind !== 'BROADCAST' ? (
              <>
                <select value={previewLanguage} onChange={(e) => setPreviewLanguage(e.target.value as 'RU' | 'KK')} className="crm-input h-9 w-32 py-1">
                  <option value="RU">русский</option>
                  <option value="KK">казахский</option>
                </select>
                <button type="button" disabled={previewLoading} onClick={() => void aiSample()} className="btn btn-secondary btn-sm">
                  {previewLoading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  Пример от ИИ
                </button>
              </>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-ink-500">Добавьте получателей, чтобы увидеть сообщение.</p>
        )}
        {previewError && <p className="text-sm text-red-600">{previewError}</p>}
        {preview ? (
          <div className="max-w-md whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-emerald-50 px-3.5 py-2.5 text-[14px] leading-relaxed text-ink-900 dark:bg-emerald-950/30">
            {preview}
          </div>
        ) : null}
        {kind !== 'BROADCAST' ? (
          <p className="text-[11px] text-ink-500">
            Это пример. ИИ пишет каждому родителю своё сообщение на его языке (казахский — если родитель раньше писал по-казахски
            или так указано в карточке), без изменения суммы, срока и ссылки.
          </p>
        ) : null}
      </section>

      <section className="crm-card space-y-3 p-4">
        <h2 className="text-sm font-semibold text-ink-900">4. Когда отправить</h2>
        <div className="flex flex-wrap gap-2">
          {([
            ['NOW', 'Сейчас'],
            ['ONCE', 'В дату и время'],
            ...(kind === 'BROADCAST' ? [['MONTHLY', 'Каждый месяц'], ['WEEKLY', 'Каждую неделю']] as const : []),
          ] as Array<readonly [CampaignInput['schedule'], string]>).map(([id, label]) => (
            <button key={id} type="button" data-active={schedule === id} onClick={() => { setSchedule(id); if (id === 'WEEKLY' && scheduleDay > 7) setScheduleDay(1); }} className="chip">
              {label}
            </button>
          ))}
        </div>
        {schedule === 'ONCE' ? (
          <div className="flex flex-wrap gap-3">
            <input type="date" min={now.date} value={scheduleDate} onChange={(e) => setScheduleDate(e.target.value)} className="crm-input w-44" />
            <input type="time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} className="crm-input w-32" />
          </div>
        ) : null}
        {schedule === 'MONTHLY' ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-700">
            число
            <select value={scheduleDay} onChange={(e) => setScheduleDay(Number(e.target.value))} className="crm-input w-20">
              {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => <option key={day} value={day}>{day}</option>)}
            </select>
            в
            <input type="time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} className="crm-input w-32" />
          </div>
        ) : null}
        {schedule === 'WEEKLY' ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-700">
            <select value={scheduleDay} onChange={(e) => setScheduleDay(Number(e.target.value))} className="crm-input w-40">
              {WEEKDAYS.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}
            </select>
            в
            <input type="time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} className="crm-input w-32" />
          </div>
        ) : null}
        <p className="text-[11px] text-ink-500">
          Время — Алматы. Защита номера: сообщения уходят по одному с паузой, только с {settings?.windowStartHour ?? 9}:00
          до {settings?.windowEndHour ?? 21}:00 и не больше {settings?.dailyLimit ?? 100} в день; остальное — на следующее утро.
        </p>
      </section>

      <div className="crm-card sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-1 z-10 flex flex-wrap items-center justify-end gap-2 p-3 shadow-lg">
        {error && <p role="alert" className="w-full text-sm text-red-600">{error}</p>}
        <div className="mr-auto text-[13px]">
          <strong>Получателей · {sendable.length}</strong>
          {recipients.length > sendable.length && <span> · Отписались {recipients.length - sendable.length}</span>}
          <p className="text-xs text-ink-600">{timing} · Алматы</p>
        </div>
        <button type="button" onClick={onCancel} className="btn btn-secondary">Отмена</button>
        <button type="button" onClick={onSubmit} disabled={submitting} className="btn btn-primary">
          {schedule === 'NOW' ? <MessageSquare className="h-4 w-4" /> : <CalendarClock className="h-4 w-4" />}
          Проверить и продолжить
        </button>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={schedule === 'NOW' ? 'Отправить сейчас?' : 'Запланировать?'}
        message={`«${name.trim()}». ${timing} (Алматы). ${confirmText}`}
        confirmLabel={schedule === 'NOW' ? `Отправить ${sendable.length}` : 'Запланировать'}
        danger={false}
        loading={submitting}
        onConfirm={() => void submit()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

function reminderGap(hours: number): string {
  if (hours % 24 !== 0) return `${hours} ч`;
  const days = hours / 24;
  if (days % 7 === 0) return days === 7 ? 'неделю' : `${days / 7} ${plural(days / 7, 'неделю', 'недели', 'недель')}`;
  return `${days} ${plural(days, 'день', 'дня', 'дней')}`;
}

function plural(n: number, one: string, few: string, many: string) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

// --- campaign screen ----------------------------------------------------------------------------

function CampaignView({
  token,
  id,
  isAdmin,
  refreshKey,
  onBack,
  onOpenChat,
  onCopy,
}: {
  token: string;
  id: string;
  isAdmin: boolean;
  refreshKey: number;
  onBack: () => void;
  onOpenChat: (conversationId: string) => void;
  onCopy: (prefill: Partial<CampaignInput>, kind: CampaignKind) => void;
}) {
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [recipientQuery, setRecipientQuery] = useState('');
  const [filter, setFilter] = useState<RecipientStatus | 'ALL'>('ALL');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<null | { title: string; message: string; label: string; run: () => Promise<void>; danger?: boolean }>(null);

  const load = useCallback(async () => {
    try {
      setCampaign(await fetchCampaign(token, id));
      setError('');
    } catch (err) {
      setError(errorText(err, 'Не удалось загрузить кампанию'));
    }
  }, [token, id]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError('');
    try {
      await action();
      await load();
    } catch (err) {
      setError(errorText(err, 'Не получилось'));
    } finally {
      setBusy('');
    }
  }

  if (!campaign) {
    return (
      <div className="flex justify-center py-16 text-ink-500">
        {error ? <div className="text-center"><p className="mb-3 text-sm text-red-600">{error}</p><button className="btn btn-secondary" onClick={onBack}>К списку рассылок</button></div> : <LoaderCircle className="h-6 w-6 animate-spin" />}
      </div>
    );
  }

  const Icon = KIND[campaign.kind].icon;
  const status = CAMPAIGN_STATUS[campaign.status];
  const term = recipientQuery.trim().toLowerCase();
  const digits = term.replace(/\D/g, '');
  const visible = campaign.recipients.filter(item =>
    (filter === 'ALL' || item.status === filter) &&
    (!term || [item.parentName, item.childName, item.phone].join(' ').toLowerCase().includes(term)
      || (digits && item.phone.replace(/\D/g, '').includes(digits))));

  const active = campaign.status === 'RUNNING' || campaign.status === 'SCHEDULED';

  function copyNextMonth() {
    if (!campaign) return;
    const nextMonth = campaign.month ? shiftMonth(campaign.month, 1) : null;
    const kept = campaign.recipients.filter((item) => item.status !== 'REMOVED' && item.status !== 'OPTED_OUT');
    onCopy({
      kind: campaign.kind,
      name: nextMonth ? defaultName(campaign.kind, nextMonth) : `${campaign.name} (копия)`,
      template: campaign.template,
      amount: campaign.amount,
      dueDate: shiftDate(campaign.dueDate, 1),
      month: nextMonth,
      link: campaign.link,
      schedule: 'NOW',
      reminderIntervalHours: campaign.reminderIntervalHours,
      maxReminders: campaign.maxReminders,
      sourceCampaignId: campaign.id,
      recipients: kept.map((item) => ({
        phone: item.phone,
        parentName: item.parentName,
        childName: item.childName,
        amount: item.vars?.amount ?? null,
        date: shiftDate(item.vars?.date ?? null, 1),
      })),
    }, campaign.kind);
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <button type="button" onClick={onBack} className="btn btn-ghost btn-sm" aria-label="Назад">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${KIND[campaign.kind].tone}`}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-lg font-bold text-ink-900">
            {campaign.name}
            <span className={`badge ${status.cls}`}>{status.label}</span>
          </h1>
          <p className="mt-0.5 text-xs text-ink-500">
            {KIND[campaign.kind].label}
            {campaign.kind === 'PAYMENT' && campaign.amount ? ` · ${money(campaign.amount)}` : ''}
            {campaign.kind === 'PAYMENT' && campaign.dueDate ? ` · до ${formatDay(campaign.dueDate)}` : ''}
            {campaign.kind === 'OQU' && campaign.month ? ` · табель за ${monthName(campaign.month)}` : ''}
            {campaign.kind !== 'BROADCAST' ? ` · повтор через ${campaign.reminderIntervalHours} ч, до ${campaign.maxReminders} раз` : ''}
            {scheduleText(campaign) ? ` · ${scheduleText(campaign)}` : ''}
            {campaign.createdByName ? ` · создал(а) ${campaign.createdByName}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && active ? (
            <button type="button" disabled={!!busy} onClick={() => void run('pause', () => campaignAction(token, id, 'pause'))} className="btn btn-secondary btn-sm">
              <Pause className="h-3.5 w-3.5" />
              Пауза
            </button>
          ) : null}
          {isAdmin && campaign.status === 'PAUSED' ? (
            <button type="button" disabled={!!busy} onClick={() => void run('resume', () => campaignAction(token, id, 'resume'))} className="btn btn-secondary btn-sm">
              <Play className="h-3.5 w-3.5" />
              Продолжить
            </button>
          ) : null}
          {isAdmin && (active || campaign.status === 'PAUSED') ? (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => setConfirm({
                title: 'Отменить кампанию?',
                message: 'Неотправленные сообщения и повторные напоминания не уйдут. Вернуть кампанию после отмены нельзя.',
                label: 'Отменить кампанию',
                danger: true,
                run: () => run('cancel', () => campaignAction(token, id, 'cancel')),
              })}
              className="btn btn-secondary btn-sm text-red-600"
            >
              <XCircle className="h-3.5 w-3.5" />
              Отменить
            </button>
          ) : null}
          {isAdmin ? (
            <button type="button" onClick={copyNextMonth} className="btn btn-secondary btn-sm">
              <Copy className="h-3.5 w-3.5" />
              На следующий месяц
            </button>
          ) : null}
          {isAdmin && (campaign.status === 'COMPLETED' || campaign.status === 'CANCELLED') ? (
            <button
              type="button"
              onClick={() => setConfirm({
                title: 'Удалить кампанию?',
                message: 'Кампания и её статусы удалятся. Сообщения в чатах останутся.',
                label: 'Удалить',
                danger: true,
                run: async () => {
                  await deleteCampaign(token, id);
                  onBack();
                },
              })}
              className="btn btn-ghost btn-sm text-red-600"
              aria-label="Удалить кампанию"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        <input type="search" aria-label="Поиск получателя" className="crm-input sm:!w-64" placeholder="Родитель, ребёнок или телефон" value={recipientQuery} onChange={e => setRecipientQuery(e.target.value)} />
        <button type="button" data-active={filter === 'ALL'} onClick={() => setFilter('ALL')} className="chip">
          Все · {campaign.recipients.length}
        </button>
        {STATUS_ORDER.filter((key) => campaign.counts[key]).map((key) => (
          <button key={key} type="button" data-active={filter === key} onClick={() => setFilter(key)} className="chip">
            {RECIPIENT_STATUS[key].label} · {campaign.counts[key]}
          </button>
        ))}
      </div>

      {error ? <p className="mb-2 text-sm text-red-600">{error}</p> : null}

      <div className="crm-card overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-[var(--color-line)] bg-ink-50/80 text-[11px] uppercase tracking-wide text-ink-500">
            <tr>
              <th className="px-3 py-2.5">Получатель</th>
              <th className="px-3 py-2.5">Статус</th>
              <th className="px-3 py-2.5">Последнее сообщение</th>
              <th className="px-3 py-2.5 text-right">Действия</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => (
              <RecipientRow
                key={item.id}
                item={item}
                campaign={campaign}
                isAdmin={isAdmin}
                busy={busy}
                onOpenChat={onOpenChat}
                onComplete={(type) => void run(`${item.id}:${type}`, () => completeRecipient(token, id, item.id, type))}
                onRemove={() => setConfirm({
                  title: 'Убрать из кампании?',
                  message: `${item.parentName || item.phone} больше не получит сообщений этой кампании.`,
                  label: 'Убрать',
                  danger: true,
                  run: () => run(`${item.id}:remove`, () => removeRecipient(token, id, item.id)),
                })}
              />
            ))}
            {visible.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-10 text-center text-ink-400">{term ? 'Получатели не найдены' : 'Нет получателей с таким статусом'}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title}
        message={confirm?.message ?? ''}
        confirmLabel={confirm?.label}
        danger={confirm?.danger ?? true}
        onConfirm={() => {
          const action = confirm;
          setConfirm(null);
          void action?.run();
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function RecipientRow({
  item,
  campaign,
  isAdmin,
  busy,
  onOpenChat,
  onComplete,
  onRemove,
}: {
  item: CampaignRecipient;
  campaign: CampaignDetail;
  isAdmin: boolean;
  busy: string;
  onOpenChat: (conversationId: string) => void;
  onComplete: (type: 'PAID' | 'DONE') => void;
  onRemove: () => void;
}) {
  const cancelledQueued = campaign.status === 'CANCELLED' && item.status === 'QUEUED';
  const status = cancelledQueued
    ? { label: 'не отправлено (отменено)', cls: 'bg-ink-100 text-ink-500' }
    : RECIPIENT_STATUS[item.status] ?? { label: item.status, cls: 'bg-ink-100 text-ink-700' };
  const finished = ['PAID', 'CONFIRMED', 'DONE', 'REMOVED', 'OPTED_OUT'].includes(item.status);
  const amount = item.vars?.amount ?? campaign.amount;
  const attention = item.status === 'PAID_PENDING' || item.status === 'NO_RESPONSE' || item.status === 'MANAGER';
  return (
    <tr className={`border-b border-[var(--color-line)] last:border-0 ${attention ? 'bg-amber-50/50 dark:bg-amber-950/10' : ''}`}>
      <td className="px-3 py-2.5 align-top">
        <p className="font-medium text-ink-900">{item.parentName || item.phone}</p>
        <p className="text-[11px] text-ink-500">
          {item.parentName ? item.phone : ''}
          {item.childName ? ` · ${item.childName}` : ''}
          {campaign.kind === 'PAYMENT' && amount ? ` · ${money(amount)}` : ''}
          {item.channelType === 'TELEGRAM' ? ' · Telegram' : ''}
        </p>
      </td>
      <td className="px-3 py-2.5 align-top">
        <span className={`badge ${status.cls}`}>{status.label}</span>
        <p className="mt-1 text-[11px] text-ink-500">
          {item.attempts > 1 ? `напоминаний: ${item.attempts - 1}` : ''}
          {item.lastSentAt ? `${item.attempts > 1 ? ' · ' : ''}${formatDateTime(item.lastSentAt)}` : ''}
          {item.completedByName ? ` · отметил(а) ${item.completedByName}` : ''}
        </p>
        {item.error && (item.status === 'FAILED' || item.status === 'STALE' || item.status === 'OPTED_OUT') ? (
          <p className="mt-0.5 text-[11px] text-red-600">{item.error}</p>
        ) : null}
      </td>
      <td className="max-w-xs px-3 py-2.5 align-top">
        {item.lastText ? (
          <p className="line-clamp-2 text-[12px] text-ink-600" title={item.lastText}>{item.lastText}</p>
        ) : <span className="text-ink-400">—</span>}
      </td>
      <td className="px-3 py-2.5 text-right align-top">
        <div className="flex flex-wrap justify-end gap-1.5">
          {campaign.kind === 'PAYMENT' && !finished ? (
            <button type="button" disabled={!!busy} onClick={() => onComplete('PAID')} className="btn btn-secondary btn-sm">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              Оплата получена
            </button>
          ) : null}
          {!finished ? (
            <button type="button" disabled={!!busy} onClick={() => onComplete('DONE')} className="btn btn-ghost btn-sm" title="Например, вы сами увидели оплату или подтверждение в OQU">
              Выполнено вручную
            </button>
          ) : null}
          {item.conversationId ? (
            <button type="button" onClick={() => onOpenChat(item.conversationId!)} className="btn btn-ghost btn-sm">
              <MessageSquare className="h-3.5 w-3.5" />
              Чат
            </button>
          ) : null}
          {isAdmin && item.status !== 'REMOVED' && !finished ? (
            <button type="button" disabled={!!busy} onClick={onRemove} className="btn btn-ghost btn-sm text-ink-400 hover:text-red-600" title="Убрать из кампании">
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

// --- groups -------------------------------------------------------------------------------------

function GroupsView({ token, isAdmin, onBack }: { token: string; isAdmin: boolean; onBack: () => void }) {
  const [groups, setGroups] = useState<BroadcastGroup[] | null>(null);
  const [editing, setEditing] = useState<null | { id?: string; name: string; members: RecipientDraft[] }>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<BroadcastGroup | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setGroups((await fetchBroadcastGroups(token)).items);
    } catch (err) {
      setError(errorText(err, 'Не удалось загрузить группы'));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function open(group: BroadcastGroup) {
    try {
      const detail = await fetchBroadcastGroup(token, group.id);
      setEditing({ id: detail.id, name: detail.name, members: detail.members });
    } catch (err) {
      setError(errorText(err, 'Не удалось открыть группу'));
    }
  }

  async function save() {
    if (!editing) return;
    if (!editing.name.trim()) {
      setError('Введите название группы');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await saveBroadcastGroup(token, { ...editing, name: editing.name.trim() });
      setEditing(null);
      await load();
    } catch (err) {
      setError(errorText(err, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => setEditing(null)} className="btn btn-ghost btn-sm" aria-label="Назад">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="text-lg font-bold text-ink-900">{editing.id ? 'Группа' : 'Новая группа'}</h1>
        </div>
        <section className="crm-card space-y-3 p-4">
          <label className="block text-xs font-medium text-ink-600">
            Название
            <input
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder="Группа английский 1"
              disabled={!isAdmin}
              className="crm-input mt-1"
            />
          </label>
          <RecipientsEditor
            token={token}
            kind="PAYMENT"
            recipients={editing.members}
            onChange={(members) => setEditing({ ...editing, members })}
          />
        </section>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        {isAdmin ? (
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="btn btn-secondary">Отмена</button>
            <button type="button" disabled={saving} onClick={() => void save()} className="btn btn-primary">
              {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
              Сохранить группу
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <button type="button" onClick={onBack} className="btn btn-ghost btn-sm" aria-label="Назад">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h1 className="flex-1 text-lg font-bold text-ink-900">Группы получателей</h1>
        {isAdmin ? (
          <button type="button" onClick={() => setEditing({ name: '', members: [] })} className="btn btn-primary btn-sm">
            <Plus className="h-3.5 w-3.5" />
            Создать группу
          </button>
        ) : null}
      </div>
      {error ? <p className="mb-2 text-sm text-red-600">{error}</p> : null}
      {groups === null ? (
        <div className="flex justify-center py-10"><LoaderCircle className="h-5 w-5 animate-spin text-ink-400" /></div>
      ) : groups.length === 0 ? (
        <div className="crm-card p-8 text-center text-sm text-ink-500">
          Групп пока нет. Например: «Группа английский 1», «Ваучер OQU».
        </div>
      ) : (
        <div className="space-y-2">
          {groups.map((group) => (
            <div key={group.id} className="crm-card flex items-center gap-3 p-3.5">
              <Users className="h-5 w-5 text-ink-400" />
              <button type="button" onClick={() => void open(group)} className="min-w-0 flex-1 text-left">
                <p className="truncate text-sm font-semibold text-ink-900">{group.name}</p>
                <p className="text-xs text-ink-500">{group.memberCount} {plural(group.memberCount, 'номер', 'номера', 'номеров')}</p>
              </button>
              {isAdmin ? (
                <button type="button" onClick={() => setDeleting(group)} className="btn btn-ghost btn-sm text-ink-400 hover:text-red-600" aria-label="Удалить группу">
                  <Trash2 className="h-4 w-4" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Удалить группу?"
        message={`Группа «${deleting?.name ?? ''}» удалится. Клиенты и кампании останутся.`}
        onConfirm={() => {
          const group = deleting;
          setDeleting(null);
          if (group) void deleteBroadcastGroup(token, group.id).then(load).catch((err) => setError(errorText(err, 'Не удалось удалить')));
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

// --- number protection settings -----------------------------------------------------------------

function SettingsDialog({
  token,
  settings,
  canWrite,
  onClose,
  onSaved,
}: {
  token: string;
  settings: BroadcastSettings;
  canWrite: boolean;
  onClose: () => void;
  onSaved: (settings: BroadcastSettings) => void;
}) {
  const [value, setValue] = useState({
    dailyLimit: settings.dailyLimit,
    windowStartHour: settings.windowStartHour,
    windowEndHour: settings.windowEndHour,
    minDelaySeconds: settings.minDelaySeconds,
    maxDelaySeconds: settings.maxDelaySeconds,
    reminderIntervalHours: settings.reminderIntervalHours,
    maxReminders: settings.maxReminders,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const field = (key: keyof typeof value, label: string) => (
    <label className="block text-xs font-medium text-ink-600">
      {label}
      <input
        value={value[key]}
        disabled={!canWrite}
        inputMode="numeric"
        onChange={(e) => setValue({ ...value, [key]: Number(e.target.value.replace(/\D/g, '')) || 0 })}
        className="crm-input mt-1"
      />
    </label>
  );

  async function save() {
    setSaving(true);
    setError('');
    try {
      onSaved(await saveBroadcastSettings(token, value));
    } catch (err) {
      setError(errorText(err, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-xl">
        <div className="mb-3 flex items-center gap-2">
          <Settings2 className="h-5 w-5 text-ink-500" />
          <p className="flex-1 text-base font-semibold text-ink-900">Защита номера WhatsApp</p>
          <button type="button" onClick={onClose} aria-label="Закрыть" className="rounded p-1 text-ink-400 hover:text-ink-800">
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="mb-3 text-[13px] text-ink-500">
          WhatsApp подключён неофициально, поэтому рассылки идут осторожно. Ответы на входящие сообщения в лимит не входят.
        </p>
        <div className="grid grid-cols-2 gap-3">
          {field('dailyLimit', 'Сообщений рассылок в день')}
          <div className="grid grid-cols-2 gap-2">
            {field('windowStartHour', 'С (час)')}
            {field('windowEndHour', 'До (час)')}
          </div>
          {field('minDelaySeconds', 'Пауза от, сек')}
          {field('maxDelaySeconds', 'Пауза до, сек')}
          {field('reminderIntervalHours', 'Повтор напоминания через, ч')}
          {field('maxReminders', 'Повторов не больше')}
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-[12px] text-ink-500">
          <BellRing className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Если WhatsApp вернёт {settings.errorStopThreshold} ошибки подряд, отправка остановится, и здесь появится предупреждение.
        </p>
        {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
        {canWrite ? (
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn btn-secondary btn-sm">Отмена</button>
            <button type="button" disabled={saving} onClick={() => void save()} className="btn btn-primary btn-sm">
              {saving ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
              Сохранить
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
