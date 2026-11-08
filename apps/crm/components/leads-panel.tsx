'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Columns3,
  Filter,
  LoaderCircle,
  Plus,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  createLead,
  deleteLead,
  fetchBoard,
  fetchLeads,
  fetchSiteCatalog,
  moveLead,
  type BoardResponse,
  type Lead,
} from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { LeadDrawer } from '@/components/lead-drawer';
import { SourceBadge } from '@/components/source-badge';
import { sourceLabel, statusColor, statusLabel } from '@/lib/labels';
import { LEAD_SOURCES, LEAD_STATUSES } from '@kadamedu/shared';

const HIDDEN_BOARD_STATUSES = new Set(['FIRST_CONTACT', 'TRIAL_BOOKED', 'TRIAL_COMPLETED']);
const BOARD_STATUSES = LEAD_STATUSES.filter((status) => !HIDDEN_BOARD_STATUSES.has(status));

type ViewMode = 'kanban' | 'table';
type Props = { token: string; canAssign?: boolean; canDelete?: boolean };

export function LeadsPanel({ token, canAssign = false, canDelete = false }: Props) {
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
  const [showCreate, setShowCreate] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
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
      pageSize: 100,
    });
    setTableItems(data.items);
    setTableTotal(data.total);
  }, [token, appliedSearch, sourceFilter, statusFilter]);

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
      .filter((column) => !HIDDEN_BOARD_STATUSES.has(column.status))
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
        return {
          ...column,
          items,
          count: appliedSearch || sourceFilter || statusFilter ? items.length : column.count || items.length,
        };
      })
      .filter((column) => !statusFilter || column.status === statusFilter);
  }, [board, appliedSearch, sourceFilter, statusFilter]);

  const visibleTotal =
    view === 'table'
      ? tableTotal
      : appliedSearch || sourceFilter || statusFilter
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
    try {
      await moveLead(token, lead.id, status, position);
      await loadKanban();
    } catch (err) {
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

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink-900">Лиды</h1>
          <p className="text-sm text-ink-500">Всего: {visibleTotal}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-ink-200 bg-card p-1">
            <button
              type="button"
              onClick={() => selectView('table')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${
                view === 'table' ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-600' : 'text-ink-600'
              }`}
            >
              <Table2 className="h-4 w-4" />
              Таблица
            </button>
            <button
              type="button"
              onClick={() => selectView('kanban')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${
                view === 'kanban' ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-600' : 'text-ink-600'
              }`}
            >
              <Columns3 className="h-4 w-4" />
              Канбан
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold ${
              showFilters || sourceFilter || statusFilter
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-ink-200 bg-card text-ink-700'
            }`}
          >
            <Filter className="h-4 w-4" />
            Фильтры
          </button>

          <form onSubmit={applySearch} className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск лидов…"
              className="crm-input w-52 pl-9 sm:w-64"
            />
          </form>

          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            Новая заявка
          </button>
        </div>
      </div>

      {showFilters ? (
        <div className="crm-card flex flex-wrap gap-3 p-3">
          <label className="text-xs font-semibold text-ink-500">
            Источник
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
          <label className="text-xs font-semibold text-ink-500">
            Статус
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
          {(sourceFilter || statusFilter || appliedSearch) && (
            <button
              type="button"
              onClick={() => {
                setSourceFilter('');
                setStatusFilter('');
                setSearch('');
                setAppliedSearch('');
              }}
              className="self-end rounded-xl border border-ink-200 px-3 py-2 text-sm font-semibold text-ink-600"
            >
              Сбросить
            </button>
          )}
        </div>
      ) : null}

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      ) : null}

      {showCreate ? (
        <form onSubmit={onCreate} className="crm-card grid gap-3 p-4 md:grid-cols-3">
          <input
            required
            placeholder="Имя родителя"
            value={form.parentName}
            onChange={(e) => setForm({ ...form, parentName: e.target.value })}
            className="crm-input"
          />
          <input
            required
            placeholder="Телефон"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            className="crm-input"
          />
          <input
            required
            placeholder="Имя ребёнка"
            value={form.childName}
            onChange={(e) => setForm({ ...form, childName: e.target.value })}
            className="crm-input"
          />
          <input
            required
            type="number"
            min={3}
            max={18}
            placeholder="Возраст"
            value={form.childAge}
            onChange={(e) => setForm({ ...form, childAge: e.target.value })}
            className="crm-input"
          />
          <select
            required
            value={form.branchId}
            onChange={(e) => setForm({ ...form, branchId: e.target.value })}
            className="crm-input"
          >
            {catalog.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name || b.id}
              </option>
            ))}
          </select>
          <select
            required
            value={form.courseId}
            onChange={(e) => setForm({ ...form, courseId: e.target.value })}
            className="crm-input"
          >
            {catalog.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title || c.id}
              </option>
            ))}
          </select>
          <select
            value={form.source}
            onChange={(e) => setForm({ ...form, source: e.target.value })}
            className="crm-input"
          >
            <option value="MANUAL">Вручную</option>
            <option value="SITE">Сайт</option>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="TELEGRAM">Telegram</option>
            <option value="INSTAGRAM">Instagram</option>
            <option value="REFERRAL">Рекомендация</option>
          </select>
          <input
            placeholder="Комментарий"
            value={form.comment}
            onChange={(e) => setForm({ ...form, comment: e.target.value })}
            className="crm-input md:col-span-1"
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
          >
            {saving ? 'Сохранение…' : 'Создать'}
          </button>
        </form>
      ) : null}

      {loading && !board && tableItems.length === 0 ? (
        <div className="flex flex-1 flex-col gap-3">
          <div className="grid grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-40 animate-pulse rounded-2xl bg-ink-100" />
            ))}
          </div>
        </div>
      ) : view === 'kanban' ? (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
          {kanbanColumns.map((column) => (
            <div
              key={column.status}
              className="flex min-w-[220px] flex-1 flex-col rounded-2xl border border-ink-200 bg-ink-50"
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => void onDrop(column.status, column.items.length)}
            >
              <div
                className="flex items-center justify-between rounded-t-2xl px-3 py-3 text-white"
                style={{ background: statusColor(column.status) }}
              >
                <p className="text-sm font-bold">{statusLabel(column.status)}</p>
                <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">
                  {column.count}
                </span>
              </div>
              <div className="flex max-h-[calc(100vh-220px)] flex-col gap-2 overflow-y-auto p-2">
                {column.items.map((lead, index) => (
                  <article
                    key={lead.id}
                    draggable
                    onDragStart={() => setDraggingId(lead.id)}
                    onDragEnd={() => setDraggingId(null)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.stopPropagation();
                      void onDrop(column.status, index);
                    }}
                    onClick={() => setSelectedLeadId(lead.id)}
                    className="cursor-pointer rounded-xl border border-ink-200 bg-card p-3 shadow-sm transition hover:border-brand-400 active:cursor-grabbing"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold text-ink-900">{lead.parentName}</p>
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-semibold text-ink-400">#{lead.number}</span>
                        {canDelete ? (
                          <button
                            type="button"
                            title="Удалить лид"
                            disabled={deletingId === lead.id}
                            onClick={(e) => askRemoveLead(lead, e)}
                            className="rounded-full p-1 text-ink-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                          >
                            {deletingId === lead.id ? (
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-ink-500">
                      {lead.childName}
                      {lead.childAge ? `, ${lead.childAge} лет` : ''}
                    </p>
                    <p className="mt-1 text-xs font-medium text-ink-700">{lead.phone}</p>
                    {lead.course?.title ? (
                      <p className="mt-2 truncate text-xs text-brand-700">{lead.course.title}</p>
                    ) : null}
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <SourceBadge source={lead.source} />
                      <span className="truncate text-[11px] text-ink-400">
                        {lead.manager?.name ?? 'Без менеджера'}
                      </span>
                    </div>
                  </article>
                ))}
                {column.items.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-ink-400">Пусто</p>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="crm-card overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink-200 bg-ink-50 text-xs uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-4 py-3 font-semibold">#</th>
                <th className="px-4 py-3 font-semibold">Родитель</th>
                <th className="px-4 py-3 font-semibold">Ребёнок</th>
                <th className="px-4 py-3 font-semibold">Телефон</th>
                <th className="px-4 py-3 font-semibold">Курс</th>
                <th className="px-4 py-3 font-semibold">Источник</th>
                <th className="px-4 py-3 font-semibold">Статус</th>
                <th className="px-4 py-3 font-semibold">Менеджер</th>
                {canDelete ? <th className="px-4 py-3 font-semibold" /> : null}
              </tr>
            </thead>
            <tbody>
              {tableItems.map((lead) => (
                <tr
                  key={lead.id}
                  className="cursor-pointer border-b border-ink-100 last:border-0 hover:bg-ink-50"
                  onClick={() => setSelectedLeadId(lead.id)}
                >
                  <td className="px-4 py-3 text-ink-400">{lead.number}</td>
                  <td className="px-4 py-3 font-semibold text-ink-900">{lead.parentName}</td>
                  <td className="px-4 py-3 text-ink-600">
                    {lead.childName}
                    {lead.childAge ? `, ${lead.childAge}` : ''}
                  </td>
                  <td className="px-4 py-3 text-ink-700">{lead.phone}</td>
                  <td className="px-4 py-3 text-ink-600">{lead.course?.title ?? '—'}</td>
                  <td className="px-4 py-3">
                    <SourceBadge source={lead.source} />
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-white"
                      style={{ background: statusColor(lead.status) }}
                    >
                      {statusLabel(lead.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-ink-600">{lead.manager?.name ?? '—'}</td>
                  {canDelete ? (
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        title="Удалить"
                        disabled={deletingId === lead.id}
                        onClick={(e) => askRemoveLead(lead, e)}
                        className="rounded-full p-1.5 text-ink-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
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
              {tableItems.length === 0 ? (
                <tr>
                  <td colSpan={canDelete ? 9 : 8} className="px-4 py-10 text-center text-ink-400">
                    Лидов не найдено
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}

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
