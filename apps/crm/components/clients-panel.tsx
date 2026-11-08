'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { LoaderCircle, Search } from 'lucide-react';
import { fetchClients, type ClientRow } from '@/lib/api';
import { sourceLabel } from '@/lib/labels';

type Props = { token: string };

export function ClientsPanel({ token }: Props) {
  const [items, setItems] = useState<ClientRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-ink-900">Клиенты</h1>
          <p className="text-sm text-ink-500">Всего: {total}</p>
        </div>
        <form onSubmit={onSearch} className="flex gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по имени, телефону…"
              className="crm-input w-72 rounded-full pl-9"
            />
          </div>
          <button
            type="submit"
            className="rounded-full border border-ink-200 bg-card px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-ink-50"
          >
            Найти
          </button>
        </form>
      </div>

      {error ? <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p> : null}

      {loading ? (
        <div className="flex items-center justify-center py-20 text-ink-500">
          <LoaderCircle className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <div className="crm-card overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink-200 bg-ink-50 text-xs uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Родитель</th>
                <th className="px-4 py-3 font-semibold">Телефон</th>
                <th className="px-4 py-3 font-semibold">Дети</th>
                <th className="px-4 py-3 font-semibold">Филиал</th>
                <th className="px-4 py-3 font-semibold">Менеджер</th>
                <th className="px-4 py-3 font-semibold">Источник</th>
                <th className="px-4 py-3 font-semibold">Лиды</th>
              </tr>
            </thead>
            <tbody>
              {items.map((client) => (
                <tr key={client.id} className="border-b border-ink-100 last:border-0">
                  <td className="px-4 py-3 font-semibold text-ink-900">{client.parentName}</td>
                  <td className="px-4 py-3 text-ink-700">{client.phone}</td>
                  <td className="px-4 py-3 text-ink-600">
                    {client.children.map((c) => c.name).join(', ') || '—'}
                  </td>
                  <td className="px-4 py-3 text-ink-600">{client.branch?.name ?? '—'}</td>
                  <td className="px-4 py-3 text-ink-600">{client.manager?.name ?? '—'}</td>
                  <td className="px-4 py-3 text-ink-600">{sourceLabel(client.source)}</td>
                  <td className="px-4 py-3 text-ink-600">{client._count?.leads ?? 0}</td>
                </tr>
              ))}
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-400">
                    Клиентов пока нет
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
