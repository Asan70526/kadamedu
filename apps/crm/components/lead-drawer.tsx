'use client';

import { FormEvent, useEffect, useState } from 'react';
import { LoaderCircle, Trash2, X } from 'lucide-react';
import {
  assignLead,
  commentLead,
  deleteLead,
  fetchLead,
  fetchManagers,
  updateLeadStatus,
  type Lead,
} from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { SourceBadge } from '@/components/source-badge';
import { statusColor, statusLabel } from '@/lib/labels';
import { LEAD_STATUSES } from '@kadamedu/shared';

const HIDDEN = new Set(['FIRST_CONTACT', 'TRIAL_BOOKED', 'TRIAL_COMPLETED']);
const STATUSES = LEAD_STATUSES.filter((s) => !HIDDEN.has(s));

type Props = {
  token: string;
  leadId: string;
  canAssign: boolean;
  canDelete?: boolean;
  onClose: () => void;
  onChanged: () => void;
  onDeleted?: () => void;
};

export function LeadDrawer({
  token,
  leadId,
  canAssign,
  canDelete = false,
  onClose,
  onChanged,
  onDeleted,
}: Props) {
  const [lead, setLead] = useState<Lead | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [managerId, setManagerId] = useState('');
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [managers, setManagers] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const data = await fetchLead(token, leadId);
        if (cancelled) return;
        setLead(data);
        setStatus(data.status);
        setManagerId(data.managerId ?? '');
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Не удалось загрузить лид');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [token, leadId]);

  useEffect(() => {
    if (!canAssign) return;
    fetchManagers(token)
      .then((rows) => setManagers(rows.map((m) => ({ id: m.id, name: m.name }))))
      .catch(() => setManagers([]));
  }, [token, canAssign]);

  async function saveStatus() {
    if (!lead || status === lead.status) return;
    setSaving(true);
    setError('');
    try {
      const updated = await updateLeadStatus(token, lead.id, status);
      setLead(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сменить статус');
    } finally {
      setSaving(false);
    }
  }

  async function saveAssign() {
    if (!lead) return;
    const next = managerId || null;
    if (next === (lead.managerId ?? null)) return;
    setSaving(true);
    setError('');
    try {
      const updated = await assignLead(token, lead.id, next);
      setLead(updated);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось назначить менеджера');
    } finally {
      setSaving(false);
    }
  }

  async function onComment(event: FormEvent) {
    event.preventDefault();
    if (!lead || !comment.trim()) return;
    setSaving(true);
    setError('');
    try {
      const updated = await commentLead(token, lead.id, comment.trim());
      setLead(updated);
      setComment('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось добавить комментарий');
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!lead || !canDelete) return;
    setConfirmDelete(true);
  }

  async function confirmDeleteLead() {
    if (!lead || !canDelete) return;
    setDeleting(true);
    setError('');
    try {
      await deleteLead(token, lead.id);
      setConfirmDelete(false);
      onDeleted?.();
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить лид');
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  const history = (lead?.history ?? []).slice().sort((a, b) => {
    const at = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bt = b.createdAt ? Date.parse(b.createdAt) : 0;
    return bt - at;
  });

  const activities = (lead?.activities ?? []).filter((row) => row.type === 'LEAD_COMMENT' || row.message);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button type="button" className="absolute inset-0 bg-black/40" aria-label="Закрыть" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-md flex-col border-l border-ink-200 bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-ink-200 px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">Лид</p>
            <h2 className="text-lg font-extrabold text-ink-900">
              {lead ? `#${lead.number} · ${lead.parentName}` : 'Загрузка…'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full text-ink-400 hover:bg-ink-100 hover:text-ink-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex justify-center py-16 text-ink-500">
              <LoaderCircle className="h-6 w-6 animate-spin" />
            </div>
          ) : lead ? (
            <div className="space-y-5">
              {error ? (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
                  {error}
                </p>
              ) : null}

              <div className="crm-card space-y-2 p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-500">Статус</span>
                  <span
                    className="rounded-full px-2.5 py-1 text-xs font-semibold text-white"
                    style={{ background: statusColor(lead.status) }}
                  >
                    {statusLabel(lead.status)}
                  </span>
                </div>
                <p>
                  <span className="text-ink-500">Телефон:</span>{' '}
                  <span className="font-semibold text-ink-900">{lead.phone}</span>
                </p>
                <p>
                  <span className="text-ink-500">Ребёнок:</span>{' '}
                  <span className="font-semibold text-ink-900">
                    {lead.childName}
                    {lead.childAge ? `, ${lead.childAge}` : ''}
                  </span>
                </p>
                <p>
                  <span className="text-ink-500">Курс:</span>{' '}
                  <span className="font-semibold text-ink-900">{lead.course?.title ?? '—'}</span>
                </p>
                <p>
                  <span className="text-ink-500">Филиал:</span>{' '}
                  <span className="font-semibold text-ink-900">{lead.branch?.name ?? '—'}</span>
                </p>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-ink-500">Источник</span>
                  <SourceBadge source={lead.source} />
                </div>
                {lead.comment ? (
                  <p className="rounded-xl bg-ink-50 px-3 py-2 text-ink-700">{lead.comment}</p>
                ) : null}
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                  Сменить статус
                </label>
                <div className="flex gap-2">
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="crm-input"
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {statusLabel(s)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={saving || status === lead.status}
                    onClick={() => void saveStatus()}
                    className="rounded-xl bg-brand-600 px-4 text-sm font-bold text-white disabled:opacity-50"
                  >
                    OK
                  </button>
                </div>
              </div>

              {canAssign ? (
                <div className="space-y-2">
                  <label className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                    Менеджер
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={managerId}
                      onChange={(e) => setManagerId(e.target.value)}
                      className="crm-input"
                    >
                      <option value="">Без менеджера</option>
                      {managers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={saving || managerId === (lead.managerId ?? '')}
                      onClick={() => void saveAssign()}
                      className="rounded-xl border border-ink-200 px-4 text-sm font-bold text-ink-700 disabled:opacity-50"
                    >
                      OK
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-ink-500">
                  Менеджер: <span className="font-semibold text-ink-800">{lead.manager?.name ?? '—'}</span>
                </p>
              )}

              <form onSubmit={onComment} className="space-y-2">
                <label className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                  Комментарий
                </label>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={3}
                  placeholder="Заметка по лиду…"
                  className="crm-input resize-none"
                />
                <button
                  type="submit"
                  disabled={saving || !comment.trim()}
                  className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                >
                  Добавить
                </button>
              </form>

              {activities.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-400">Заметки</h3>
                  <ul className="mt-2 space-y-2">
                    {activities.slice(0, 12).map((row) => (
                      <li key={row.id} className="rounded-xl border border-ink-100 bg-ink-50 px-3 py-2 text-sm">
                        <p className="text-ink-800">{row.message}</p>
                        <p className="mt-1 text-[11px] text-ink-400">
                          {row.actor?.name ?? 'Система'}
                          {row.createdAt ? ` · ${new Date(row.createdAt).toLocaleString('ru-RU')}` : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {history.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-400">История</h3>
                  <ul className="mt-2 space-y-2">
                    {history.slice(0, 12).map((row) => (
                      <li key={row.id} className="rounded-xl border border-ink-100 px-3 py-2 text-sm">
                        <p className="font-semibold text-ink-800">
                          {(row.fromStatus ? `${statusLabel(row.fromStatus)} → ` : '') +
                            statusLabel(row.toStatus)}
                        </p>
                        {row.note ? <p className="mt-0.5 text-ink-500">{row.note}</p> : null}
                        <p className="mt-1 text-[11px] text-ink-400">
                          {row.changedBy?.name ?? 'Система'}
                          {row.createdAt ? ` · ${new Date(row.createdAt).toLocaleString('ru-RU')}` : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {canDelete ? (
                <button
                  type="button"
                  disabled={deleting || saving}
                  onClick={() => void onDelete()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
                >
                  {deleting ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  Удалить лид
                </button>
              ) : null}
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-ink-500">{error || 'Лид не найден'}</p>
          )}
        </div>
      </aside>

      <ConfirmDialog
        open={confirmDelete}
        title="Удалить лид?"
        message={
          lead
            ? `Лид #${lead.number} (${lead.parentName}) будет удалён безвозвратно.`
            : 'Лид будет удалён безвозвратно.'
        }
        confirmLabel="Удалить"
        loading={deleting}
        onCancel={() => {
          if (!deleting) setConfirmDelete(false);
        }}
        onConfirm={() => void confirmDeleteLead()}
      />
    </div>
  );
}
