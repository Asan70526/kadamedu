'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Baby,
  BellOff,
  Building2,
  LoaderCircle,
  Phone,
  RefreshCw,
  Search,
  UserRound,
} from 'lucide-react';
import { deleteClient, fetchClients, updateClient, type ClientRow } from '@/lib/api';
import { SourceBadge } from '@/components/source-badge';

type Props = { token: string; canDelete: boolean };

/** Card fields for «Рассылки»: parent, child, direction, monthly fee, language, no broadcasts. */
function ClientCardDialog({
  token,
  client,
  onClose,
  onSaved,
  onDeleted,
  canDelete,
}: {
  token: string;
  client: ClientRow;
  onClose: () => void;
  onSaved: (client: ClientRow) => void;
  onDeleted: () => void;
  canDelete: boolean;
}) {
  const [parentName, setParentName] = useState(client.parentName);
  const [childName, setChildName] = useState(client.childName ?? '');
  const [direction, setDirection] = useState(client.direction ?? '');
  const [monthlyFee, setMonthlyFee] = useState(client.monthlyFee ? String(client.monthlyFee) : '');
  const [language, setLanguage] = useState<'RU' | 'KK'>(client.language === 'KK' ? 'KK' : 'RU');
  const [optOut, setOptOut] = useState(Boolean(client.broadcastOptOut));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (confirmDelete || deleting) return;
    setSaving(true);
    setError('');
    try {
      const fee = monthlyFee.trim() ? Number(monthlyFee.replace(/\D/g, '')) : null;
      const updated = await updateClient(token, client.id, {
        parentName: parentName.trim() || client.parentName,
        childName: childName.trim() || null,
        direction: direction.trim() || null,
        monthlyFee: fee,
        language,
        broadcastOptOut: optOut,
      });
      onSaved({ ...client, ...updated });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!canDelete || !confirmDelete || deleting || saving) return;
    setDeleting(true);
    setError('');
    try {
      await deleteClient(token, client.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить клиента');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={() => { if (!deleting) onClose(); }}>
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md space-y-3 rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-xl"
      >
        <div>
          <p className="text-base font-semibold text-ink-900">Карточка клиента</p>
          <p className="text-xs text-ink-500">{client.phone}</p>
        </div>
        <label className="block text-xs font-medium text-ink-600">
          Имя родителя
          <input value={parentName} onChange={(e) => setParentName(e.target.value)} className="crm-input mt-1" />
        </label>
        <label className="block text-xs font-medium text-ink-600">
          ФИО ребёнка
          <input value={childName} onChange={(e) => setChildName(e.target.value)} className="crm-input mt-1" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-ink-600">
            Направление
            <input value={direction} onChange={(e) => setDirection(e.target.value)} className="crm-input mt-1" placeholder="Английский" />
          </label>
          <label className="block text-xs font-medium text-ink-600">
            Оплата в месяц, ₸
            <input
              value={monthlyFee}
              onChange={(e) => setMonthlyFee(e.target.value)}
              inputMode="numeric"
              className="crm-input mt-1"
              placeholder="20000"
            />
          </label>
        </div>
        <label className="block text-xs font-medium text-ink-600">
          Язык общения
          <select value={language} onChange={(e) => setLanguage(e.target.value as 'RU' | 'KK')} className="crm-input mt-1">
            <option value="RU">Русский</option>
            <option value="KK">Казахский</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={optOut} onChange={(e) => setOptOut(e.target.checked)} />
          Не присылать рассылки и напоминания (клиент отписался)
        </label>
        {confirmDelete ? (
          <div className="space-y-2 rounded-lg border border-red-300 p-3">
            <p className="text-sm font-semibold text-ink-900">Удалить клиента «{client.parentName}» навсегда?</p>
            <p className="text-xs text-ink-600">Карточку нельзя восстановить. Если есть связанные записи, удаление будет заблокировано.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={deleting} onClick={() => { setConfirmDelete(false); setError(''); }} className="btn btn-secondary btn-sm">
                Не удалять
              </button>
              <button type="button" disabled={deleting} onClick={() => void remove()} className="btn btn-secondary btn-sm text-red-600">
                {deleting ? 'Удаляю…' : 'Удалить навсегда'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {canDelete ? (
              <button type="button" disabled={saving} onClick={() => { setError(''); setConfirmDelete(true); }} className="btn btn-secondary btn-sm mr-auto text-red-600">
                Удалить клиента
              </button>
            ) : null}
            <button type="button" onClick={onClose} className="btn btn-secondary btn-sm">Отмена</button>
            <button type="submit" disabled={saving} className="btn btn-primary btn-sm">
              {saving ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
              Сохранить
            </button>
          </div>
        )}
        {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      </form>
    </div>
  );
}

export function ClientsPanel({ token, canDelete }: Props) {
  const [items, setItems] = useState<ClientRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<ClientRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchClients(token, { search: query || undefined });
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить клиентов');
    } finally {
      setLoading(false);
    }
  }, [token, query]);

  useEffect(() => {
    void load();
  }, [load]);

  function onSearch(event: FormEvent) {
    event.preventDefault();
    setQuery(search.trim());
  }

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">
            База родителей
          </p>
          <h1 className="mt-0.5 text-2xl font-semibold text-ink-900">Клиенты</h1>
          <p className="text-sm text-ink-500">Всего в базе: {total}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={onSearch} className="flex gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск по имени, телефону…"
                className="crm-input w-64 rounded-full pl-9 sm:w-72"
              />
            </div>
            <button
              type="submit"
              className="rounded-full bg-brand-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-brand-700"
            >
              Найти
            </button>
          </form>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-card px-3.5 py-2 text-xs font-semibold text-ink-700 transition hover:border-brand-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Обновить
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center py-20 text-ink-500">
          <LoaderCircle className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <div className="crm-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink-200 bg-ink-50/80 text-xs uppercase tracking-wider text-ink-500">
              <tr>
                <th className="px-4 py-3.5 font-bold">Родитель</th>
                <th className="px-4 py-3.5 font-bold">Телефон</th>
                <th className="px-4 py-3.5 font-bold">Дети</th>
                <th className="px-4 py-3.5 font-bold">Филиал</th>
                <th className="px-4 py-3.5 font-bold">Менеджер</th>
                <th className="px-4 py-3.5 font-bold">Источник</th>
                <th className="px-4 py-3.5 font-bold text-right">Лиды</th>
              </tr>
            </thead>
            <tbody>
              {items.map((client) => (
                <tr
                  key={client.id}
                  onClick={() => setEditing(client)}
                  title="Открыть карточку"
                  className="cursor-pointer border-b border-ink-100 transition last:border-0 hover:bg-ink-50/60"
                >
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">
                        {client.parentName.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <p className="flex items-center gap-1 font-bold text-ink-900">
                          {client.parentName}
                          {client.broadcastOptOut ? (
                            <BellOff className="h-3.5 w-3.5 text-ink-400" aria-label="Отписан от рассылок" />
                          ) : null}
                        </p>
                        <p className="text-[11px] text-ink-400">
                          {client.language === 'KK' ? 'казахский' : 'русский'}
                          {client.direction ? ` · ${client.direction}` : ''}
                          {client.monthlyFee ? ` · ${client.monthlyFee.toLocaleString('ru-RU')} ₸/мес` : ''}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <a
                      href={`tel:${client.phone.replace(/[^\d+]/g, '')}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1.5 font-semibold text-ink-800 hover:text-brand-600"
                    >
                      <Phone className="h-3.5 w-3.5 text-brand-600" />
                      {client.phone}
                    </a>
                  </td>
                  <td className="px-4 py-3.5">
                    {client.childName ? (
                      <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
                        <Baby className="h-3 w-3" />
                        {client.childName}
                      </span>
                    ) : null}
                    {client.children.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {client.children.map((c) => (
                          <span
                            key={c.id}
                            className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300"
                          >
                            <Baby className="h-3 w-3" />
                            {c.name}
                            {c.age ? `, ${c.age} лет` : ''}
                          </span>
                        ))}
                      </div>
                    ) : client.childName ? null : (
                      <span className="text-ink-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-ink-600">
                    {client.branch?.name ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium">
                        <Building2 className="h-3.5 w-3.5 text-ink-400" />
                        {client.branch.name}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-ink-600">
                    {client.manager?.name ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium">
                        <UserRound className="h-3.5 w-3.5 text-ink-400" />
                        {client.manager.name}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <SourceBadge source={client.source} />
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-ink-100 px-2 text-xs font-bold text-ink-800">
                      {client._count?.leads ?? 0}
                    </span>
                  </td>
                </tr>
              ))}
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-ink-400">
                    Клиентов по вашему запросу не найдено
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
      {editing ? (
        <ClientCardDialog
          token={token}
          client={editing}
          canDelete={canDelete}
          onDeleted={() => { setEditing(null); void load(); }}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setItems((prev) => prev.map((item) => (item.id === saved.id ? { ...item, ...saved } : item)));
            setEditing(null);
          }}
        />
      ) : null}
    </div>
  );
}
