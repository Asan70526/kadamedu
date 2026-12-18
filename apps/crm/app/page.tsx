'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowRight,
  BarChart3,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Megaphone,
  MessageSquare,
  Sparkles,
  Target,
  Users,
  UserRound,
  Zap,
} from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { HandoffAlerts } from '@/components/handoff-alerts';
import { ProfileDialog } from '@/components/profile-dialog';
import { connectRealtime, type RealtimeSocket } from '@/lib/realtime';
import { roleLabel } from '@/lib/labels';
import {
  fetchConversationStats,
  getApiUrl,
  login,
  logoutRequest,
  restoreSession,
  type CrmUser,
} from '@/lib/api';

const PanelFallback = () => (
  <div className="flex h-40 items-center justify-center text-sm text-ink-400">
    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
    Загрузка…
  </div>
);

const DashboardPanel = dynamic(
  () => import('@/components/dashboard-panel').then((m) => m.DashboardPanel),
  { ssr: false, loading: PanelFallback },
);
const LeadsPanel = dynamic(
  () => import('@/components/leads-panel').then((m) => m.LeadsPanel),
  { ssr: false, loading: PanelFallback },
);
const ClientsPanel = dynamic(
  () => import('@/components/clients-panel').then((m) => m.ClientsPanel),
  { ssr: false, loading: PanelFallback },
);
const WazzupPanel = dynamic(
  () => import('@/components/wazzup-panel').then((m) => m.WazzupPanel),
  { ssr: false, loading: PanelFallback },
);
const BroadcastsPanel = dynamic(
  () => import('@/components/broadcasts-panel').then((m) => m.BroadcastsPanel),
  { ssr: false, loading: PanelFallback },
);
const UsersPanel = dynamic(
  () => import('@/components/users-panel').then((m) => m.UsersPanel),
  { ssr: false, loading: PanelFallback },
);
const IntegrationsPanel = dynamic(
  () => import('@/components/integrations-panel').then((m) => m.IntegrationsPanel),
  { ssr: false, loading: PanelFallback },
);
const AiAssistantPanel = dynamic(
  () => import('@/components/ai-assistant-panel').then((m) => m.AiAssistantPanel),
  { ssr: false, loading: PanelFallback },
);
const AnalyticsPanel = dynamic(
  () => import('@/components/analytics-panel').then((m) => m.AnalyticsPanel),
  { ssr: false, loading: PanelFallback },
);
const AutomationPanel = dynamic(
  () => import('@/components/automation-panel').then((m) => m.AutomationPanel),
  { ssr: false, loading: PanelFallback },
);

function formatUnreadBadge(count: number): string | null {
  if (count <= 0) return null;
  if (count > 99) return '99+';
  return String(count);
}

type Tab =
  | 'dashboard'
  | 'leads'
  | 'clients'
  | 'wazzup'
  | 'broadcasts'
  | 'ai'
  | 'analytics'
  | 'automation'
  | 'users'
  | 'integrations';

const TAB_KEY = 'kadamedu_crm_tab';
const TAB_IDS: Tab[] = [
  'dashboard',
  'leads',
  'clients',
  'wazzup',
  'broadcasts',
  'ai',
  'analytics',
  'automation',
  'users',
  'integrations',
];

const NAV: Array<{
  id: Tab;
  label: string;
  /** Shorter label for the phone bottom bar. */
  short?: string;
  icon: typeof LayoutDashboard;
  group: 'work' | 'manage';
  roles?: string[];
}> = [
  { id: 'dashboard', label: 'Рабочий стол', short: 'Стол', icon: LayoutDashboard, group: 'work' },
  { id: 'leads', label: 'Лиды', icon: Target, group: 'work' },
  { id: 'wazzup', label: 'Чаты', icon: MessageSquare, group: 'work' },
  { id: 'clients', label: 'Клиенты', icon: UserRound, group: 'work' },
  { id: 'broadcasts', label: 'Рассылки', icon: Megaphone, group: 'work' },
  { id: 'ai', label: 'ИИ-ассистент', short: 'ИИ', icon: Sparkles, group: 'manage' },
  { id: 'analytics', label: 'Аналитика', icon: BarChart3, group: 'manage' },
  { id: 'automation', label: 'Автоматизация', short: 'Авто', icon: Zap, group: 'manage', roles: ['ADMIN', 'SUPERVISOR'] },
  { id: 'users', label: 'Команда', icon: Users, group: 'manage', roles: ['ADMIN', 'SUPERVISOR'] },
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState<CrmUser | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('leads');
  const [campaignId, setCampaignId] = useState<string>();
  const [unreadChats, setUnreadChats] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  /** Chat to open in «Чаты» (toast, or ?chat=<id> from a Telegram alert). */
  const [openChatRequest, setOpenChatRequest] = useState<{ id: string; nonce: number } | null>(null);

  const syncUnread = useCallback((tokenValue: string) => {
    void fetchConversationStats(tokenValue)
      .then((stats) => setUnreadChats(stats.unread ?? 0))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setTab(readSavedTab());
    const chatId = new URLSearchParams(window.location.search).get('chat');
    if (chatId) {
      setTab('wazzup');
      setOpenChatRequest({ id: chatId, nonce: Date.now() });
      const url = new URL(window.location.href);
      url.searchParams.delete('chat');
      url.searchParams.set('tab', 'wazzup');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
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
    let cancelled = false;
    let socket: RealtimeSocket | null = null;
    let timer = 0;

    if (!cancelled) socket = connectRealtime(token);
    const bump = () => syncUnread(token);
    socket?.on('message.new', bump);
    socket?.on('conversation.updated', bump);
    socket?.on('conversation.deleted', bump);
    timer = window.setInterval(bump, 60_000);

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
      socket?.removeAllListeners();
      socket?.disconnect();
    };
  }, [token, syncUnread]);

  function selectTab(next: Tab) {
    setCampaignId(undefined);
    setOpenChatRequest(null);
    setTab(next);
    persistTab(next);
  }

  function openChatFromAlert(conversationId: string) {
    selectTab('wazzup');
    setOpenChatRequest({ id: conversationId, nonce: Date.now() });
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
    const navItems = [
      ...visibleNav,
      ...(user.role === 'ADMIN'
        ? [{ id: 'integrations' as Tab, label: 'Интеграции', icon: KeyRound, group: 'manage' as const }]
        : []),
    ];
    const groups: Array<{ id: 'work' | 'manage'; label: string }> = [
      { id: 'work', label: 'Работа' },
      { id: 'manage', label: 'Управление' },
    ];

    return (
      <div className="flex min-h-screen bg-page">
        <aside className="crm-rail sticky top-0 hidden h-screen w-[64px] shrink-0 flex-col border-r border-[var(--color-line)] bg-card md:flex lg:w-[232px]">
          <div className="flex h-14 items-center gap-2.5 px-4 lg:px-4">
            <BrandLogo size={28} priority className="rounded-lg" />
            <div className="hidden min-w-0 leading-tight lg:block">
              <p className="truncate text-[13px] font-semibold text-ink-900">KADAMEDU</p>
              <p className="text-[11px] text-ink-400">CRM</p>
            </div>
          </div>

          <nav className="flex flex-1 flex-col gap-5 overflow-y-auto px-2.5 pt-2 lg:px-3">
            {groups.map((group) => {
              const items = navItems.filter((item) => item.group === group.id);
              if (!items.length) return null;
              return (
                <div key={group.id} className="flex flex-col gap-0.5">
                  <p className="mb-1 hidden px-2.5 text-[11px] font-medium text-ink-400 lg:block">
                    {group.label}
                  </p>
                  {items.map((item) => {
                    const Icon = item.icon;
                    const badge = item.id === 'wazzup' ? formatUnreadBadge(unreadChats) : null;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={item.label}
                        data-active={tab === item.id}
                        onClick={() => selectTab(item.id)}
                        className="nav-item justify-center lg:justify-start"
                      >
                        <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        <span className="hidden flex-1 truncate text-left lg:block">{item.label}</span>
                        {badge ? (
                          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-semibold text-white lg:static lg:h-5 lg:min-w-5 dark:text-ink-950">
                            {badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div className="border-t border-[var(--color-line)] p-2.5 lg:p-3">
            <div className="flex flex-col items-center gap-1 lg:flex-row lg:gap-2">
              <button
                type="button"
                title="Профиль и уведомления"
                onClick={() => setProfileOpen(true)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left hover:bg-ink-50"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-100 text-xs font-semibold text-ink-700">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden min-w-0 flex-1 leading-tight lg:block">
                  <span className="block truncate text-[13px] font-medium text-ink-900">{user.name}</span>
                  <span className="block truncate text-[11px] text-ink-400">{roleLabel(user.role)} · профиль</span>
                </span>
              </button>
              <ThemeToggle className="!h-8 !w-8 !rounded-lg" />
              <button
                type="button"
                title="Выйти"
                onClick={logout}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 hover:bg-ink-100 hover:text-ink-800"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </aside>

        {/* Phones: navigation moves to a bottom bar. */}
        <nav className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-1 overflow-x-auto border-t border-[var(--color-line)] bg-card/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur md:hidden">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const badge = item.id === 'wazzup' ? formatUnreadBadge(unreadChats) : null;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`relative flex min-w-[62px] flex-1 flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-medium ${
                  active ? 'text-brand-600' : 'text-ink-500'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={1.75} />
                <span className="max-w-full truncate">{item.short ?? item.label}</span>
                {badge ? (
                  <span className="absolute right-2 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[9px] font-semibold text-white">
                    {badge}
                  </span>
                ) : null}
              </button>
            );
          })}
          <ThemeToggle className="shrink-0" />
          <button
            type="button"
            title="Профиль и уведомления"
            onClick={() => setProfileOpen(true)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-500"
          >
            <UserRound className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Выйти"
            onClick={logout}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-400"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </nav>

        <main
          className={`min-w-0 flex-1 ${
            tab === 'wazzup'
              ? 'overflow-hidden px-2 pb-24 pt-2 sm:px-4 sm:pt-4 md:pb-4'
              : 'overflow-auto px-4 pb-24 pt-5 sm:px-6 md:pb-8 lg:px-8 lg:pt-7'
          }`}
        >
          {tab === 'dashboard' ? (
            <DashboardPanel token={token} role={user.role} onNavigate={selectTab} onOpenChat={openChatFromAlert}
              onOpenCampaign={id => { selectTab('broadcasts'); setCampaignId(id); }} />
          ) : null}
          {tab === 'leads' ? (
            <LeadsPanel
              token={token}
              userId={user.id}
              canAssign={user.role === 'ADMIN'}
              canDelete={user.role === 'ADMIN' || user.role === 'MANAGER'}
            />
          ) : null}
          {tab === 'clients' ? <ClientsPanel token={token} canDelete={user.role === 'ADMIN'} /> : null}
          {tab === 'wazzup' ? (
            <WazzupPanel
              token={token}
              userId={user.id}
              canAssignLead={user.role === 'ADMIN'}
              canSend={user.role === 'ADMIN' || user.role === 'MANAGER'}
              onUnreadChange={setUnreadChats}
              openChatRequest={openChatRequest}
            />
          ) : null}
          {tab === 'broadcasts' ? (
            <BroadcastsPanel initialCampaign={campaignId} token={token} role={user.role} onOpenChat={openChatFromAlert} />
          ) : null}
          {tab === 'ai' ? (
            <AiAssistantPanel token={token} canWrite={user.role === 'ADMIN'} />
          ) : null}
          {tab === 'analytics' ? <AnalyticsPanel token={token} /> : null}
          {tab === 'automation' ? (
            <AutomationPanel token={token} canWrite={user.role === 'ADMIN'} />
          ) : null}
          {tab === 'users' ? <UsersPanel token={token} canWrite={user.role === 'ADMIN'} /> : null}
          {tab === 'integrations' && user.role === 'ADMIN' ? (
            <IntegrationsPanel token={token} />
          ) : null}
        </main>

        <HandoffAlerts token={token} onOpenChat={openChatFromAlert} />
        {profileOpen ? (
          <ProfileDialog token={token} name={user.name} role={user.role} onClose={() => setProfileOpen(false)} />
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-page">
      <div className="flex items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2.5">
          <BrandLogo size={28} priority className="rounded-lg" />
          <span className="text-[13px] font-semibold text-ink-900">KADAMEDU</span>
        </div>
        <ThemeToggle className="!h-8 !w-8 !rounded-lg" />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <form onSubmit={onSubmit} className="w-full max-w-[360px]">
          <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Вход в CRM</h1>
          <p className="mt-1.5 text-sm text-ink-500">Для менеджеров и администраторов центра.</p>

          <label className="mt-8 block">
            <span className="crm-label">Email</span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="crm-input mt-1.5 !h-10"
            />
          </label>

          <label className="mt-4 block">
            <span className="crm-label">Пароль</span>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="crm-input mt-1.5 !h-10"
            />
          </label>

          {error ? (
            <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </p>
          ) : null}

          <button type="submit" disabled={loading} className="btn btn-primary mt-6 !h-10 w-full">
            {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
            Войти
            {!loading ? <ArrowRight className="h-4 w-4" /> : null}
          </button>
        </form>
      </div>
      <p className="pb-6 text-center text-[11px] text-ink-400">{getApiUrl()}</p>
    </div>
  );
}
