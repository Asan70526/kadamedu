'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Baby,
  Building2,
  LoaderCircle,
  Phone,
  RefreshCw,
  Search,
  UserRound,
} from 'lucide-react';
import { fetchClients, type ClientRow } from '@/lib/api';
import { SourceBadge } from '@/components/source-badge';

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
                  className="border-b border-ink-100 transition last:border-0 hover:bg-ink-50/60"
                >
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">
                        {client.parentName.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <p className="font-bold text-ink-900">{client.parentName}</p>
                        {client.language ? (
                          <p className="text-[11px] text-ink-400">Язык: {client.language}</p>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <a
                      href={`tel:${client.phone.replace(/[^\d+]/g, '')}`}
                      className="inline-flex items-center gap-1.5 font-semibold text-ink-800 hover:text-brand-600"
                    >
                      <Phone className="h-3.5 w-3.5 text-brand-600" />
                      {client.phone}
                    </a>
                  </td>
                  <td className="px-4 py-3.5">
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
                    ) : (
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
    </div>
  );
}
