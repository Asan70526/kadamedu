'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { LoaderCircle, Pencil, Plus, X } from 'lucide-react';
import {
  createUser,
  fetchUsers,
  resetUserPassword,
  updateUser,
  type UserRow,
} from '@/lib/api';
import { roleLabel } from '@/lib/labels';

type Props = { token: string; canWrite: boolean };

const EMPTY_FORM = {
  name: '',
  email: '',
  password: '',
  role: 'MANAGER',
  phone: '',
};

export function UsersPanel({ token, canWrite }: Props) {
  const [items, setItems] = useState<UserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    phone: '',
    role: 'MANAGER',
    isActive: true,
  });
  const [newPassword, setNewPassword] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchUsers(token);
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить пользователей');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  function openEdit(user: UserRow) {
    setEditing(user);
    setEditForm({
      name: user.name,
      phone: user.phone ?? '',
      role: user.role,
      isActive: user.isActive,
    });
    setNewPassword('');
    setError('');
  }

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await createUser(token, {
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        phone: form.phone.trim() || undefined,
      });
      setShowCreate(false);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать пользователя');
    } finally {
      setSaving(false);
    }
  }

  async function onSaveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError('');
    try {
      await updateUser(token, editing.id, {
        name: editForm.name.trim(),
        phone: editForm.phone.trim() || null,
        role: editForm.role,
        isActive: editForm.isActive,
      });
      if (newPassword.trim()) {
        await resetUserPassword(token, editing.id, newPassword.trim());
      }
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(user: UserRow) {
    if (!canWrite) return;
    setError('');
    try {
      await updateUser(token, user.id, { isActive: !user.isActive });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось изменить статус');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-ink-900">Пользователи</h1>
          <p className="text-sm text-ink-500">Всего: {total}</p>
        </div>
        {canWrite ? (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            Добавить
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      ) : null}

      {showCreate && canWrite ? (
        <form onSubmit={onCreate} className="crm-card grid gap-3 p-4 md:grid-cols-3">
          <input
            required
            placeholder="Имя"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="crm-input"
          />
          <input
            required
            type="email"
            placeholder="Email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="crm-input"
          />
          <input
            required
            type="password"
            minLength={10}
            placeholder="Пароль (мин. 10)"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            className="crm-input"
          />
          <select
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
            className="crm-input"
          >
            <option value="MANAGER">Менеджер</option>
            <option value="SUPERVISOR">Супервизор</option>
            <option value="ADMIN">Админ</option>
          </select>
          <input
            placeholder="Телефон"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            className="crm-input"
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
          >
            {saving ? 'Сохранение…' : 'Создать'}
          </button>
        </form>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center py-20 text-ink-500">
          <LoaderCircle className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <div className="crm-card overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-ink-200 bg-ink-50 text-xs uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Имя</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Роль</th>
                <th className="px-4 py-3 font-semibold">Филиал</th>
                <th className="px-4 py-3 font-semibold">Статус</th>
                {canWrite ? <th className="px-4 py-3 font-semibold">Действия</th> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((user) => (
                <tr key={user.id} className="border-b border-ink-100 last:border-0">
                  <td className="px-4 py-3 font-semibold text-ink-900">{user.name}</td>
                  <td className="px-4 py-3 text-ink-700">{user.email}</td>
                  <td className="px-4 py-3 text-ink-700">{roleLabel(user.role)}</td>
                  <td className="px-4 py-3 text-ink-600">{user.branch?.name ?? '—'}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      disabled={!canWrite}
                      onClick={() => void toggleActive(user)}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        user.isActive
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-ink-100 text-ink-500'
                      }`}
                    >
                      {user.isActive ? 'Активен' : 'Отключён'}
                    </button>
                  </td>
                  {canWrite ? (
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => openEdit(user)}
                        className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Изменить
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && canWrite ? (
        <div className="fixed inset-0 z-40 flex justify-end bg-ink-950/40" onClick={() => setEditing(null)}>
          <form
            onSubmit={onSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col border-l border-ink-200 bg-card shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-ink-200 px-5 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-ink-900">Редактирование</h2>
                <p className="text-xs text-ink-500">{editing.email}</p>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="rounded-full p-2 hover:bg-ink-100">
                <X className="h-5 w-5 text-ink-500" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              <label className="block text-xs font-semibold text-ink-500">
                Имя
                <input
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
              <label className="block text-xs font-semibold text-ink-500">
                Телефон
                <input
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  className="crm-input mt-1"
                />
              </label>
              <label className="block text-xs font-semibold text-ink-500">
                Роль
                <select
                  value={editForm.role}
                  onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                  className="crm-input mt-1"
                >
                  <option value="MANAGER">Менеджер</option>
                  <option value="SUPERVISOR">Супервизор</option>
                  <option value="ADMIN">Админ</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm font-semibold text-ink-700">
                <input
                  type="checkbox"
                  checked={editForm.isActive}
                  onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })}
                />
                Активен
              </label>
              <label className="block text-xs font-semibold text-ink-500">
                Новый пароль (необязательно, мин. 10)
                <input
                  type="password"
                  minLength={10}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="crm-input mt-1"
                  placeholder="Оставьте пустым, чтобы не менять"
                />
              </label>
            </div>
            <div className="border-t border-ink-200 px-5 py-4">
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-full bg-brand-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
              >
                {saving ? 'Сохранение…' : 'Сохранить'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
