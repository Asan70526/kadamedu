'use client';

import { FormEvent, useEffect, useState } from 'react';
import { ArrowRight, LoaderCircle } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { clearToken, fetchMe, setSession, updateOwnPassword } from '@/lib/api';

export default function AuthCallbackPage() {
  const [accessToken, setAccessToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const type = fragment.get('type');
    const access = fragment.get('access_token');
    const refresh = fragment.get('refresh_token');
    const linkError = new URLSearchParams(window.location.search).get('error_description');

    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);

    if (linkError) {
      setError(linkError);
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    if (type !== 'invite' || !access || !refresh) {
      setError('Ссылка приглашения недействительна или уже использована.');
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setSession(access, refresh);
    setAccessToken(access);
    void fetchMe(access)
      .then((user) => {
        if (!cancelled) setEmail(user.email);
      })
      .catch((cause: unknown) => {
        clearToken();
        if (!cancelled) {
          setAccessToken('');
          setError(cause instanceof Error ? cause.message : 'Не удалось проверить приглашение.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!accessToken) return;
    if (password.length < 8) {
      setError('Пароль должен содержать не менее 8 символов.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Пароли не совпадают.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await updateOwnPassword(accessToken, password);
      window.location.replace('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось установить пароль.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-ink-50 via-page to-brand-50 px-4">
      <form onSubmit={onSubmit} className="crm-card w-full max-w-md p-8 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandLogo size={44} priority />
            <div>
              <h1 className="text-xl font-extrabold text-ink-900">KADAMEDU CRM</h1>
              <p className="text-sm text-ink-500">Завершение приглашения</p>
            </div>
          </div>
          <ThemeToggle />
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-10 text-ink-500">
            <LoaderCircle className="mr-2 h-5 w-5 animate-spin" />
            Проверяем приглашение…
          </div>
        ) : accessToken ? (
          <>
            <p className="mt-6 text-sm text-ink-600">
              {email ? `Аккаунт: ${email}. ` : ''}Задайте новый пароль для входа в CRM.
            </p>
            <label className="mt-5 block text-sm font-semibold text-ink-700">
              Новый пароль
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="crm-input mt-2"
              />
            </label>
            <label className="mt-4 block text-sm font-semibold text-ink-700">
              Повторите пароль
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="crm-input mt-2"
              />
            </label>
            {error ? <p className="mt-4 text-sm font-medium text-red-600">{error}</p> : null}
            <button
              type="submit"
              disabled={saving}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-brand-600 px-5 py-3 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
              Сохранить пароль
              <ArrowRight className="h-4 w-4" />
            </button>
          </>
        ) : (
          <>
            <p className="mt-6 text-sm text-ink-600">
              Приглашение не удалось проверить. Попросите администратора отправить новое.
            </p>
            {error ? <p className="mt-3 text-sm font-medium text-red-600">{error}</p> : null}
            <a
              href="/"
              className="mt-6 inline-flex w-full items-center justify-center rounded-full bg-brand-600 px-5 py-3 text-sm font-bold text-white hover:bg-brand-700"
            >
              Вернуться ко входу
            </a>
          </>
        )}
      </form>
    </div>
  );
}
