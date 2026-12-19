'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlarmClock,
  BellRing,
  Columns3,
  Filter,
  LoaderCircle,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  createLead,
  deleteLead,
  fetchBoard,
  fetchLeads,
  fetchManagers,
  fetchSiteCatalog,
  moveLead,
  setLeadNextAction,
  type BoardResponse,
  type Lead,
} from '@/lib/api';
import dynamic from 'next/dynamic';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { SourceBadge } from '@/components/source-badge';

const LeadDrawer = dynamic(
  () => import('@/components/lead-drawer').then((m) => m.LeadDrawer),
  { ssr: false },
);
import { sourceLabel, statusColor, statusLabel } from '@/lib/labels';
import {
  KANBAN_VISIBLE_STATUSES,
  LEAD_PAYMENT_PATH_LABELS,
  LEAD_LOST_REASON_LABELS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  type LeadLostReasonCode,
  type LeadPaymentPath,
} from '@kadamedu/shared';

const BOARD_STATUSES = KANBAN_VISIBLE_STATUSES;

type ViewMode = 'kanban' | 'table';
type Props = { token: string; userId?: string; canAssign?: boolean; canDelete?: boolean };
type ReminderFilter = '' | 'overdue' | 'today';

const CLOSED_STATUSES = new Set(['ENROLLED', 'REJECTED']);

/** Where the lead's next contact date stands relative to now. */
function nextActionState(lead: Lead): 'overdue' | 'today' | 'later' | null {
  if (!lead.nextActionAt || CLOSED_STATUSES.has(lead.status)) return null;
  const at = new Date(lead.nextActionAt);
  if (Number.isNaN(at.getTime())) return null;
  const now = new Date();
  if (at.getTime() < now.getTime()) return 'overdue';
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  return at.getTime() <= endOfDay.getTime() ? 'today' : 'later';
}

function formatNextAction(value: string) {
  const at = new Date(value);
  const now = new Date();
  const sameDay = at.toDateString() === now.toDateString();
  const time = at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `сегодня ${time}`;
  return `${at.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })} ${time}`;
}

function NextActionBadge({ lead }: { lead: Lead }) {
  const state = nextActionState(lead);
  if (!state || !lead.nextActionAt) return null;
  const tone =
    state === 'overdue'
      ? 'text-red-600 dark:text-red-400'
      : state === 'today'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-ink-500';
  return (
    <span title="Следующее касание" className={`inline-flex items-center gap-1 text-[11px] font-medium ${tone}`}>
      <BellRing className="h-3 w-3" />
      {formatNextAction(lead.nextActionAt)}
    </span>
  );
}

/** Real phone numbers only: messenger ids like «telegram:5045…» are not callable. */
function displayPhone(phone: string | null | undefined): string | null {
  if (!phone || !/^\+?\d[\d\s()-]{6,}$/.test(phone.trim())) return null;
  return phone.trim();
}

function initials(name?: string | null) {
  return (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

const SOURCE_ICON: Record<string, typeof Phone> = {
  WHATSAPP: Phone,
  TELEGRAM: MessageCircle,
  INSTAGRAM: MessageCircle,
};

type DragProps = {
  draggable: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
};

function LeadCard({
  lead,
  dragging,
  canDelete,
  deleting,
  onOpen,
  onDelete,
  onRemind,
  dragProps,
}: {
  lead: Lead;
  dragging: boolean;
  canDelete: boolean;
  deleting: boolean;
  onOpen: () => void;
  onDelete: (e: React.MouseEvent) => void;
  onRemind: (e: React.MouseEvent) => void;
  dragProps: DragProps;
}) {
  const reminder = nextActionState(lead);
  const phone = displayPhone(lead.phone);
  const child = [lead.childName, lead.childAge ? `${lead.childAge} лет` : null].filter(Boolean).join(', ');
  const SourceIcon = SOURCE_ICON[lead.source];
  return (
    <article
      {...dragProps}
      onClick={onOpen}
      className={`group relative cursor-pointer rounded-lg border bg-card p-3 shadow-[0_1px_2px_rgb(24_24_27/5%)] transition hover:border-ink-300 hover:shadow-[0_2px_8px_rgb(24_24_27/7%)] active:cursor-grabbing ${
        dragging ? 'rotate-1 opacity-40' : ''
      } ${reminder === 'overdue' ? 'border-red-200 dark:border-red-900/60' : 'border-[var(--color-line)]'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-[13px] font-medium text-ink-900">{lead.parentName}</p>
        <span className="tabular shrink-0 text-[11px] text-ink-400 transition group-hover:opacity-0">#{lead.number}</span>
      </div>
      {child ? <p className="mt-0.5 truncate text-xs text-ink-500">{child}</p> : null}
      {lead.course?.title ? <p className="mt-1.5 truncate text-xs text-ink-700">{lead.course.title}</p> : null}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="badge">
          {SourceIcon ? <SourceIcon className="h-3 w-3" /> : null}
          {sourceLabel(lead.source)}
        </span>
        {lead.paymentPath && lead.paymentPath !== 'UNKNOWN' ? (
          <span className="badge">
            {LEAD_PAYMENT_PATH_LABELS[lead.paymentPath as LeadPaymentPath] ?? lead.paymentPath}
          </span>
        ) : null}
        {lead.lostReasonCode ? (
          <span className="badge">
            {LEAD_LOST_REASON_LABELS[lead.lostReasonCode as LeadLostReasonCode] ?? lead.lostReasonCode}
          </span>
        ) : null}
        {lead.doNotContact ? (
          <span className="badge !bg-red-50 !text-red-600 dark:!bg-red-950/40 dark:!text-red-300">Не писать</span>
        ) : null}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--color-line)] pt-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {lead.manager ? (
            <>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink-100 text-[9px] font-semibold text-ink-600">
                {initials(lead.manager.name)}
              </span>
              <span className="truncate text-[11px] text-ink-500">{lead.manager.name}</span>
            </>
          ) : (
            <span className="text-[11px] text-ink-400">Без менеджера</span>
          )}
        </span>
        <NextActionBadge lead={lead} />
      </div>

      {/* Quick actions on hover */}
      <div className="absolute right-1.5 top-1.5 hidden items-center gap-0.5 rounded-md border border-[var(--color-line)] bg-card p-0.5 shadow-sm group-hover:flex">
        {phone ? (
          <a
            href={`tel:${phone.replace(/[^\d+]/g, '')}`}
            title={`Позвонить ${phone}`}
            onClick={(e) => e.stopPropagation()}
            className="flex h-6 w-6 items-center justify-center rounded text-ink-500 hover:bg-ink-100 hover:text-ink-900"
          >
            <Phone className="h-3.5 w-3.5" />
          </a>
        ) : null}
        <button
          type="button"
          title="Напомнить завтра в 10:00"
          onClick={onRemind}
          className="flex h-6 w-6 items-center justify-center rounded text-ink-500 hover:bg-ink-100 hover:text-ink-900"
        >
          <AlarmClock className="h-3.5 w-3.5" />
        </button>
        {canDelete ? (
          <button
            type="button"
            title="Удалить лид"
            disabled={deleting}
            onClick={onDelete}
            className="flex h-6 w-6 items-center justify-center rounded text-ink-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
          >
            {deleting ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          </button>
        ) : null}
      </div>
    </article>
  );
}

export function LeadsPanel({ token, userId, canAssign = false, canDelete = false }: Props) {
  const [view, setView] = useState<ViewMode>('kanban');

  useEffect(() => {
    const saved = window.localStorage.getItem('kadamedu_crm_leads_view');
    if (saved === 'table' || saved === 'kanban') setView(saved);
  }, []);

  function selectView(next: ViewMode) {
    setView(next);
    window.localStorage.setItem('kadamedu_crm_leads_view', next);
  }
  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [tableItems, setTableItems] = useState<Lead[]>([]);
  const [tableTotal, setTableTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  /** '' all · '__me' mine · '__none' unassigned · otherwise a manager id. */
  const [managerFilter, setManagerFilter] = useState('');
  const [reminderFilter, setReminderFilter] = useState<ReminderFilter>('');
  const [managers, setManagers] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    if (!canAssign) return;
    fetchManagers(token)
      .then((rows) => setManagers(rows.map((m) => ({ id: m.id, name: m.name }))))
      .catch(() => setManagers([]));
  }, [token, canAssign]);

  /** Filters the API cannot apply (or that the board loads unfiltered) run here. */
  const matchesLocal = useCallback(
    (lead: Lead) => {
      if (managerFilter === '__me' && lead.managerId !== userId) return false;
      if (managerFilter === '__none' && lead.managerId) return false;
      if (managerFilter && !managerFilter.startsWith('__') && lead.managerId !== managerFilter) return false;
      if (reminderFilter) {
        const state = nextActionState(lead);
        if (reminderFilter === 'overdue' && state !== 'overdue') return false;
        if (reminderFilter === 'today' && state !== 'overdue' && state !== 'today') return false;
      }
      return true;
    },
    [managerFilter, reminderFilter, userId],
  );

  useEffect(() => {
    const t = window.setTimeout(() => setAppliedSearch(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);
  const [catalog, setCatalog] = useState<{
    branches: Array<{ id: string; name?: string }>;
    courses: Array<{ id: string; title?: string }>;
  }>({ branches: [], courses: [] });
  const [form, setForm] = useState({
    parentName: '',
    phone: '',
    childName: '',
    childAge: '7',
    branchId: '',
    courseId: '',
    comment: '',
    source: 'MANUAL',
  });
  const [saving, setSaving] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Lead | null>(null);

  function askRemoveLead(lead: Lead, event?: { stopPropagation: () => void }) {
    event?.stopPropagation();
    if (!canDelete) return;
    setPendingDelete(lead);
  }

  async function confirmRemoveLead() {
    if (!pendingDelete || !canDelete) return;
    const lead = pendingDelete;
    setDeletingId(lead.id);
    setError('');
    try {
      await deleteLead(token, lead.id);
      setPendingDelete(null);
      if (selectedLeadId === lead.id) setSelectedLeadId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить лид');
      setPendingDelete(null);
    } finally {
      setDeletingId(null);
    }
  }

  const loadKanban = useCallback(async () => {
    const data = await fetchBoard(token);
    setBoard(data);
  }, [token]);

  const loadTable = useCallback(async () => {
    const data = await fetchLeads(token, {
      search: appliedSearch || undefined,
      source: sourceFilter || undefined,
      status: statusFilter || undefined,
      managerId:
        managerFilter === '__me'
          ? userId
          : managerFilter && !managerFilter.startsWith('__')
            ? managerFilter
            : undefined,
      pageSize: 100,
    });
    setTableItems(data.items);
    setTableTotal(data.total);
  }, [token, appliedSearch, sourceFilter, statusFilter, managerFilter, userId]);

  const localFilterOn = Boolean(managerFilter || reminderFilter);
  const visibleTableItems = useMemo(
    () => tableItems.filter(matchesLocal),
    [tableItems, matchesLocal],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (view === 'kanban') await loadKanban();
      else await loadTable();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить лиды');
    } finally {
      setLoading(false);
    }
  }, [view, loadKanban, loadTable]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    fetchSiteCatalog()
      .then((site) => {
        const branches = site.branches ?? [];
        const courses = site.courses ?? [];
        setCatalog({ branches, courses });
        setForm((prev) => ({
          ...prev,
          branchId: prev.branchId || branches[0]?.id || '',
          courseId: prev.courseId || courses[0]?.id || '',
        }));
      })
      .catch(() => undefined);
  }, []);

  const kanbanColumns = useMemo(() => {
    const columns =
      board?.columns ?? BOARD_STATUSES.map((status) => ({ status, count: 0, items: [] as Lead[] }));
    return columns
      .filter((column) => BOARD_STATUSES.includes(column.status as (typeof BOARD_STATUSES)[number]))
      .map((column) => {
        const rawItems = Array.isArray(column.items)
          ? column.items
          : column.items
            ? [column.items as Lead]
            : [];
        let items = rawItems;
        if (appliedSearch) {
          const q = appliedSearch.toLowerCase();
          items = items.filter(
            (lead) =>
              lead.parentName.toLowerCase().includes(q) ||
              lead.childName.toLowerCase().includes(q) ||
              lead.phone.toLowerCase().includes(q) ||
              String(lead.number).includes(q),
          );
        }
        if (sourceFilter) items = items.filter((lead) => lead.source === sourceFilter);
        if (statusFilter) items = statusFilter === column.status ? items : [];
        items = items.filter(matchesLocal);
        return {
          ...column,
          items,
          count:
            appliedSearch || sourceFilter || statusFilter || localFilterOn
              ? items.length
              : column.count || items.length,
        };
      })
      .filter((column) => !statusFilter || column.status === statusFilter);
  }, [board, appliedSearch, sourceFilter, statusFilter, matchesLocal, localFilterOn]);

  /** Counters for the reminder chips, over everything loaded in the current view. */
  const reminderCounts = useMemo(() => {
    const all =
      view === 'table' ? tableItems : (board?.columns ?? []).flatMap((col) => col.items ?? []);
    let overdue = 0;
    let today = 0;
    for (const lead of all) {
      const state = nextActionState(lead);
      if (state === 'overdue') overdue += 1;
      if (state === 'today') today += 1;
    }
    return { overdue, today };
  }, [view, tableItems, board]);

  const visibleTotal =
    view === 'table'
      ? localFilterOn
        ? visibleTableItems.length
        : tableTotal
      : appliedSearch || sourceFilter || statusFilter || localFilterOn
        ? kanbanColumns.reduce((sum, col) => sum + col.items.length, 0)
        : (board?.total ?? kanbanColumns.reduce((sum, col) => sum + col.items.length, 0));

  async function onDrop(status: string, targetIndex: number) {
    if (!draggingId || !board) return;
    const fromColumn = board.columns.find((col) => col.items.some((item) => item.id === draggingId));
    const lead = fromColumn?.items.find((item) => item.id === draggingId);
    if (!lead) return;

    const column = board.columns.find((col) => col.status === status);
    const siblings = (column?.items ?? []).filter((item) => item.id !== draggingId);
    const before = siblings[targetIndex - 1];
    const after = siblings[targetIndex];
    let position = Date.now();
    if (before && after) position = (before.kanbanPosition + after.kanbanPosition) / 2;
    else if (before) position = before.kanbanPosition + 1000;
    else if (after) position = after.kanbanPosition - 1000;

    setDraggingId(null);
    const previous = board;
    // Optimistic local move — avoid full board refetch on every card drop.
    setBoard({
      ...board,
      columns: board.columns.map((col) => {
        const without = col.items.filter((item) => item.id !== draggingId);
        if (col.status !== status) {
          return {
            ...col,
            items: without,
            count: col.status === fromColumn?.status ? Math.max(0, (col.count || without.length) - 1) : col.count,
          };
        }
        const nextItems = [...without];
        nextItems.splice(targetIndex, 0, { ...lead, status, kanbanPosition: position });
        return {
          ...col,
          items: nextItems,
          count:
            fromColumn?.status === status
              ? col.count
              : (col.count || without.length) + 1,
        };
      }),
    });
    try {
      await moveLead(token, lead.id, status, position);
    } catch (err) {
      setBoard(previous);
      setError(err instanceof Error ? err.message : 'Не удалось переместить');
    }
  }

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await createLead(token, {
        parentName: form.parentName.trim(),
        phone: form.phone.trim(),
        childName: form.childName.trim(),
        childAge: Number(form.childAge),
        branchId: form.branchId,
        courseId: form.courseId,
        comment: form.comment.trim() || undefined,
        source: form.source,
      });
      setShowCreate(false);
      setForm((prev) => ({
        ...prev,
        parentName: '',
        phone: '',
        childName: '',
        childAge: '7',
        comment: '',
        source: 'MANUAL',
      }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать заявку');
    } finally {
      setSaving(false);
    }
  }

  function applySearch(event: FormEvent) {
    event.preventDefault();
    setAppliedSearch(search.trim());
  }

  async function remindTomorrow(lead: Lead, event: { stopPropagation: () => void }) {
    event.stopPropagation();
    const at = new Date();
    at.setDate(at.getDate() + 1);
    at.setHours(10, 0, 0, 0);
    const iso = at.toISOString();
    const patch = (items: Lead[]) => items.map((item) => (item.id === lead.id ? { ...item, nextActionAt: iso } : item));
    setBoard((prev) =>
      prev ? { ...prev, columns: prev.columns.map((col) => ({ ...col, items: patch(col.items ?? []) })) } : prev,
    );
    setTableItems((prev) => patch(prev));
    try {
      await setLeadNextAction(token, lead.id, iso);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось поставить напоминание');
      void load();
    }
  }

  const filtersActive = Boolean(sourceFilter || statusFilter || managerFilter);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h1 className="crm-page-title">Лиды</h1>
          <span className="tabular text-[13px] text-ink-400">{visibleTotal}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={applySearch} className="relative order-last w-full sm:order-none sm:w-auto">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Имя, телефон или №"
              className="crm-input w-full pl-8 sm:w-60"
            />
          </form>
          <div className="segmented">
            <button type="button" data-active={view === 'kanban'} onClick={() => selectView('kanban')}>
              <Columns3 className="h-3.5 w-3.5" />
              Доска
            </button>
            <button type="button" data-active={view === 'table'} onClick={() => selectView('table')}>
              <Table2 className="h-3.5 w-3.5" />
              Список
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`btn btn-secondary ${showFilters || filtersActive ? '!border-ink-400 !text-ink-900' : ''}`}
          >
            <Filter className="h-3.5 w-3.5" />
            Фильтры
            {filtersActive ? <span className="status-dot bg-brand-600" /> : null}
          </button>
          <button type="button" onClick={() => setShowCreate(true)} className="btn btn-primary">
            <Plus className="h-4 w-4" />
            Новая заявка
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ['', 'Все', null],
            ['overdue', 'Просрочено', reminderCounts.overdue],
            ['today', 'На сегодня', reminderCounts.today + reminderCounts.overdue],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id || 'all'}
            type="button"
            data-active={reminderFilter === id}
            onClick={() => setReminderFilter(id)}
            className="chip"
          >
            {id ? <BellRing className="h-3.5 w-3.5" /> : null}
            {label}
            {count ? (
              <span className={`tabular ${id === 'overdue' && reminderFilter !== id ? 'text-red-600 dark:text-red-400' : 'opacity-70'}`}>
                {count}
              </span>
            ) : null}
          </button>
        ))}
        {userId ? (
          <button
            type="button"
            data-active={managerFilter === '__me'}
            onClick={() => setManagerFilter((v) => (v === '__me' ? '' : '__me'))}
            className="chip"
          >
            Мои
          </button>
        ) : null}
      </div>

      {showFilters ? (
        <div className="crm-card flex flex-wrap items-end gap-3 p-3">
          <label className="block">
            <span className="crm-label">Источник</span>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="crm-input mt-1 block min-w-[160px]"
            >
              <option value="">Все</option>
              {LEAD_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {sourceLabel(source)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="crm-label">Этап</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="crm-input mt-1 block min-w-[160px]"
            >
              <option value="">Все</option>
              {BOARD_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="crm-label">Менеджер</span>
            <select
              value={managerFilter}
              onChange={(e) => setManagerFilter(e.target.value)}
              className="crm-input mt-1 block min-w-[160px]"
            >
              <option value="">Все</option>
              {userId ? <option value="__me">Мои</option> : null}
              <option value="__none">Без менеджера</option>
              {managers
                .filter((m) => m.id !== userId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          {filtersActive || appliedSearch || reminderFilter ? (
            <button
              type="button"
              onClick={() => {
                setSourceFilter('');
                setStatusFilter('');
                setManagerFilter('');
                setReminderFilter('');
                setSearch('');
                setAppliedSearch('');
              }}
              className="btn btn-ghost"
            >
              Сбросить
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          <p>{error}</p>
          <button type="button" aria-label="Скрыть" onClick={() => setError('')} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {loading && !board && tableItems.length === 0 ? (
        <div className="flex gap-3 overflow-hidden">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex w-[272px] shrink-0 flex-col gap-2">
              <div className="skeleton h-6 w-28" />
              <div className="skeleton h-24" />
              <div className="skeleton h-24" />
            </div>
          ))}
        </div>
      ) : view === 'kanban' ? (
        <div className="-mx-4 flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          {kanbanColumns.map((column) => {
            const over = dragOverStatus === column.status && draggingId;
            return (
              <div
                key={column.status}
                className={`flex w-[272px] shrink-0 snap-start flex-col rounded-xl transition-colors ${
                  over ? 'bg-brand-50 ring-1 ring-brand-400/60' : 'bg-ink-100/60 dark:bg-ink-50'
                }`}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverStatus !== column.status) setDragOverStatus(column.status);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOverStatus(null);
                }}
                onDrop={() => {
                  setDragOverStatus(null);
                  void onDrop(column.status, column.items.length);
                }}
              >
                <div className="flex h-11 items-center justify-between gap-2 px-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="status-dot" style={{ background: statusColor(column.status) }} />
                    <p className="truncate text-[13px] font-semibold text-ink-800">{statusLabel(column.status)}</p>
                    <span className="count-pill !bg-transparent !px-0 text-ink-400">{column.count}</span>
                  </div>
                </div>
                <div className="flex max-h-[calc(100vh-240px)] min-h-[120px] flex-col gap-2 overflow-y-auto px-2 pb-2">
                  {column.items.map((lead, index) => (
                    <LeadCard
                      key={lead.id}
                      lead={lead}
                      dragging={draggingId === lead.id}
                      canDelete={canDelete}
                      deleting={deletingId === lead.id}
                      onOpen={() => setSelectedLeadId(lead.id)}
                      onDelete={(e) => askRemoveLead(lead, e)}
                      onRemind={(e) => void remindTomorrow(lead, e)}
                      dragProps={{
                        draggable: true,
                        onDragStart: () => setDraggingId(lead.id),
                        onDragEnd: () => {
                          setDraggingId(null);
                          setDragOverStatus(null);
                        },
                        onDragOver: (e) => e.preventDefault(),
                        onDrop: (e) => {
                          e.stopPropagation();
                          setDragOverStatus(null);
                          void onDrop(column.status, index);
                        },
                      }}
                    />
                  ))}
                  {column.items.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-ink-200 py-6 text-xs text-ink-400">
                      {over ? 'Отпустите здесь' : 'Нет лидов'}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="crm-card overflow-x-auto">
          <table className="crm-table min-w-[920px]">
            <thead>
              <tr>
                <th className="w-14">№</th>
                <th>Родитель</th>
                <th>Ребёнок</th>
                <th>Телефон</th>
                <th>Направление</th>
                <th>Источник</th>
                <th>Этап</th>
                <th>Менеджер</th>
                <th>Касание</th>
                {canDelete ? <th className="w-10" /> : null}
              </tr>
            </thead>
            <tbody>
              {visibleTableItems.map((lead) => (
                <tr key={lead.id} className="group cursor-pointer" onClick={() => setSelectedLeadId(lead.id)}>
                  <td className="tabular text-ink-400">{lead.number}</td>
                  <td className="font-medium text-ink-900">{lead.parentName}</td>
                  <td>
                    {lead.childName || '—'}
                    {lead.childAge ? <span className="text-ink-400">, {lead.childAge}</span> : null}
                  </td>
                  <td className="tabular">{displayPhone(lead.phone) ?? '—'}</td>
                  <td className="max-w-[180px] truncate">{lead.course?.title ?? '—'}</td>
                  <td>
                    <SourceBadge source={lead.source} />
                  </td>
                  <td>
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="status-dot" style={{ background: statusColor(lead.status) }} />
                      {statusLabel(lead.status)}
                    </span>
                  </td>
                  <td>{lead.manager?.name ?? <span className="text-ink-400">—</span>}</td>
                  <td>
                    <NextActionBadge lead={lead} />
                  </td>
                  {canDelete ? (
                    <td className="text-right">
                      <button
                        type="button"
                        title="Удалить"
                        disabled={deletingId === lead.id}
                        onClick={(e) => askRemoveLead(lead, e)}
                        className="rounded-md p-1 text-ink-300 opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 disabled:opacity-50"
                      >
                        {deletingId === lead.id ? (
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
              {visibleTableItems.length === 0 ? (
                <tr>
                  <td colSpan={canDelete ? 10 : 9} className="!h-32 text-center text-ink-400">
                    Лидов не найдено
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}

      {showCreate ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-[10vh]">
          <form onSubmit={onCreate} className="crm-card w-full max-w-lg !shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--color-line)] px-5 py-3.5">
              <h2 className="crm-section-title">Новая заявка</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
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
                  value={form.parentName}
                  onChange={(e) => setForm({ ...form, parentName: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
              <label className="block">
                <span className="crm-label">Телефон</span>
                <input
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+7 7__ ___ __ __"
                  className="crm-input mt-1"
                />
              </label>
              <label className="block">
                <span className="crm-label">Имя ребёнка</span>
                <input
                  required
                  value={form.childName}
                  onChange={(e) => setForm({ ...form, childName: e.target.value })}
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
                  value={form.childAge}
                  onChange={(e) => setForm({ ...form, childAge: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
              <label className="block">
                <span className="crm-label">Филиал</span>
                <select
                  required
                  value={form.branchId}
                  onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                  className="crm-input mt-1"
                >
                  {catalog.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name || b.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="crm-label">Направление</span>
                <select
                  required
                  value={form.courseId}
                  onChange={(e) => setForm({ ...form, courseId: e.target.value })}
                  className="crm-input mt-1"
                >
                  {catalog.courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title || c.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="crm-label">Источник</span>
                <select
                  value={form.source}
                  onChange={(e) => setForm({ ...form, source: e.target.value })}
                  className="crm-input mt-1"
                >
                  <option value="MANUAL">Вручную</option>
                  <option value="SITE">Сайт</option>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="TELEGRAM">Telegram</option>
                  <option value="INSTAGRAM">Instagram</option>
                  <option value="REFERRAL">Рекомендация</option>
                </select>
              </label>
              <label className="block">
                <span className="crm-label">Комментарий</span>
                <input
                  value={form.comment}
                  onChange={(e) => setForm({ ...form, comment: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--color-line)] px-5 py-3">
              <button type="button" onClick={() => setShowCreate(false)} className="btn btn-secondary">
                Отмена
              </button>
              <button type="submit" disabled={saving} className="btn btn-primary">
                {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
                Создать заявку
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {selectedLeadId ? (
        <LeadDrawer
          token={token}
          leadId={selectedLeadId}
          canAssign={canAssign}
          canDelete={canDelete}
          onClose={() => setSelectedLeadId(null)}
          onChanged={() => void load()}
          onDeleted={() => setSelectedLeadId(null)}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Удалить лид?"
        message={
          pendingDelete
            ? `Лид #${pendingDelete.number} (${pendingDelete.parentName}) будет удалён безвозвратно.`
            : ''
        }
        confirmLabel="Удалить"
        loading={Boolean(pendingDelete && deletingId === pendingDelete.id)}
        onCancel={() => {
          if (!deletingId) setPendingDelete(null);
        }}
        onConfirm={() => void confirmRemoveLead()}
      />
    </div>
  );
}
