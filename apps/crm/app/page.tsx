'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  MessageSquare,
  Target,
  Users,
  UserRound,
} from 'lucide-react';
import { io } from 'socket.io-client';
import { BrandLogo } from '@/components/brand-logo';
import { ClientsPanel } from '@/components/clients-panel';
import { DashboardPanel } from '@/components/dashboard-panel';
import { IntegrationsPanel } from '@/components/integrations-panel';
import { LeadsPanel } from '@/components/leads-panel';
import { ThemeToggle } from '@/components/theme-toggle';
import { UsersPanel } from '@/components/users-panel';
import { WazzupPanel } from '@/components/wazzup-panel';
import {
  fetchConversationStats,
  getApiUrl,
  getWsUrl,
  login,
  logoutRequest,
  restoreSession,
  type CrmUser,
} from '@/lib/api';

function formatUnreadBadge(count: number): string | null {
  if (count <= 0) return null;
  if (count > 99) return '99+';
  return String(count);
}

type Tab = 'dashboard' | 'leads' | 'clients' | 'wazzup' | 'users' | 'integrations';

const TAB_KEY = 'kadamedu_crm_tab';
const TAB_IDS: Tab[] = ['dashboard', 'leads', 'clients', 'wazzup', 'users', 'integrations'];

const NAV: Array<{
  id: Tab;
  label: string;
  icon: typeof LayoutDashboard;
  roles?: string[];
}> = [
  { id: 'dashboard', label: 'Стол', icon: LayoutDashboard },
  { id: 'leads', label: 'Лиды', icon: Target },
  { id: 'clients', label: 'Клиенты', icon: UserRound },
  { id: 'wazzup', label: 'Чаты', icon: MessageSquare },
  { id: 'users', label: 'Команда', icon: Users, roles: ['ADMIN', 'SUPERVISOR'] },
];

function isTab(value: string | null | undefined): value is Tab {
  return !!value && TAB_IDS.includes(value as Tab);
}

function readSavedTab(): Tab {
  if (typeof window === 'undefined') return 'leads';
  const fromUrl = new URLSearchParams(window.location.search).get('tab');
  if (isTab(fromUrl)) return fromUrl;
  const fromStorage = window.localStorage.getItem(TAB_KEY);
  if (isTab(fromStorage)) return fromStorage;
  return 'leads';
}

function persistTab(next: Tab) {
  window.localStorage.setItem(TAB_KEY, next);
  const url = new URL(window.location.href);
  url.searchParams.set('tab', next);
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

export default function CrmHomePage() {
  const [email, setEmail] = useState('admin@kadamedu.local');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState<CrmUser | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('leads');
  const [unreadChats, setUnreadChats] = useState(0);

  const syncUnread = useCallback((tokenValue: string) => {
    void fetchConversationStats(tokenValue)
      .then((stats) => setUnreadChats(stats.unread ?? 0))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setTab(readSavedTab());
    void restoreSession()
      .then((session) => {
        if (!session) return;
        setUser(session.user);
        setTokenState(session.token);
        syncUnread(session.token);
      })
      .finally(() => setBootstrapping(false));
  }, [syncUnread]);

  useEffect(() => {
    if (!token) return;
    const socket = io(`${getWsUrl()}/realtime`, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    const bump = () => syncUnread(token);
    socket.on('message.new', bump);
    socket.on('conversation.updated', bump);
    socket.on('conversation.deleted', bump);
    const timer = window.setInterval(bump, 30_000);
    return () => {
      window.clearInterval(timer);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [token, syncUnread]);

  function selectTab(next: Tab) {
    setTab(next);
    persistTab(next);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const result = await login(email.trim(), password);
      setTokenState(result.accessToken);
      setUser(result.user);
      const next = readSavedTab();
      setTab(next);
      persistTab(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка входа');
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    void logoutRequest();
    setTokenState(null);
    setUser(null);
  }

  if (bootstrapping) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page text-ink-500">
        <LoaderCircle className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (user && token) {
    const visibleNav = NAV.filter((item) => !item.roles || item.roles.includes(user.role));

    return (
      <div className="flex min-h-screen bg-page">
        <aside className="sticky top-0 flex h-screen w-[76px] shrink-0 flex-col items-center border-r border-ink-200 bg-card py-4">
          <div className="mb-6">
            <BrandLogo size={44} priority className="rounded-2xl shadow-sm" />
          </div>
          <nav className="flex flex-1 flex-col items-center gap-2">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              const badge =
                item.id === 'wazzup' ? formatUnreadBadge(unreadChats) : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => selectTab(item.id)}
                  className={`group relative flex h-11 w-11 items-center justify-center rounded-2xl transition ${
                    active
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-ink-500 hover:bg-ink-100 hover:text-ink-800'
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  {badge ? (
                    <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white shadow-sm ring-2 ring-card">
                      {badge}
                    </span>
                  ) : null}
                  <span className="pointer-events-none absolute left-[calc(100%+10px)] z-20 hidden whitespace-nowrap rounded-lg bg-ink-900 px-2.5 py-1 text-xs font-semibold text-white shadow-lg group-hover:block dark:bg-ink-100 dark:text-ink-900">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>
          <div className="mt-auto flex flex-col items-center gap-2">
            {user.role === 'ADMIN' ? (
              <button
                type="button"
                title="Интеграции API"
                onClick={() => selectTab('integrations')}
                className={`group relative flex h-11 w-11 items-center justify-center rounded-2xl transition ${
                  tab === 'integrations'
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-ink-500 hover:bg-ink-100 hover:text-ink-800'
                }`}
              >
                <KeyRound className="h-5 w-5" />
                <span className="pointer-events-none absolute left-[calc(100%+10px)] z-20 hidden whitespace-nowrap rounded-lg bg-ink-900 px-2.5 py-1 text-xs font-semibold text-white shadow-lg group-hover:block dark:bg-ink-100 dark:text-ink-900">
                  API
                </span>
              </button>
            ) : null}
            <ThemeToggle />
            <button
              type="button"
              title="Выйти"
              onClick={logout}
              className="flex h-10 w-10 items-center justify-center rounded-full text-ink-400 hover:bg-ink-100 hover:text-ink-700"
            >
              <LogOut className="h-4 w-4" />
            </button>
            <div
              title={`${user.name} · ${user.role}`}
              className="relative flex h-10 w-10 items-center justify-center rounded-full bg-ink-100 text-xs font-bold text-ink-700"
            >
              {user.name.slice(0, 1).toUpperCase()}
              <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-card bg-emerald-500" />
            </div>
          </div>
        </aside>

        <main
          className={`min-w-0 flex-1 ${
            tab === 'wazzup' ? 'overflow-hidden p-3 sm:p-4' : 'overflow-auto px-5 py-5 sm:px-7'
          }`}
        >
          {tab === 'dashboard' ? (
            <DashboardPanel token={token} role={user.role} onNavigate={selectTab} />
          ) : null}
          {tab === 'leads' ? (
            <LeadsPanel
              token={token}
              canAssign={user.role === 'ADMIN'}
              canDelete={user.role === 'ADMIN' || user.role === 'MANAGER'}
            />
          ) : null}
          {tab === 'clients' ? <ClientsPanel token={token} /> : null}
          {tab === 'wazzup' ? (
            <WazzupPanel
              token={token}
              canSend={user.role === 'ADMIN' || user.role === 'MANAGER'}
              onUnreadChange={setUnreadChats}
            />
          ) : null}
          {tab === 'users' ? <UsersPanel token={token} canWrite={user.role === 'ADMIN'} /> : null}
          {tab === 'integrations' && user.role === 'ADMIN' ? (
            <IntegrationsPanel token={token} />
          ) : null}
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-ink-50 via-page to-brand-50 px-4">
      <form onSubmit={onSubmit} className="crm-card w-full max-w-md p-8 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandLogo size={44} priority />
            <div>
              <h1 className="text-xl font-extrabold text-ink-900">KADAMEDU CRM</h1>
              <p className="text-sm text-ink-500">Вход для менеджеров</p>
            </div>
          </div>
          <ThemeToggle />
        </div>

        <label className="mt-8 block text-sm font-semibold text-ink-700">
          Email
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="crm-input mt-2"
          />
        </label>

        <label className="mt-4 block text-sm font-semibold text-ink-700">
          Пароль
          <input
            type="password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="crm-input mt-2"
          />
        </label>

        {error ? <p className="mt-4 text-sm font-medium text-red-600">{error}</p> : null}

        <button
          type="submit"
          disabled={loading}
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-brand-600 px-5 py-3 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
          Войти
          <ArrowRight className="h-4 w-4" />
        </button>

        <p className="mt-4 text-center text-xs text-ink-400">API: {getApiUrl()}</p>
      </form>
    </div>
  );
}
