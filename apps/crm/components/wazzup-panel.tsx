'use client';

import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  ArrowLeft,
  BellDot,
  Bot,
  Headset,
  Camera,
  CheckCheck,
  ChevronUp,
  Clock3,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  MessageSquare,
  Mic,
  MoreVertical,
  Paperclip,
  Phone,
  Search,
  Send,
  Smile,
  Square,
  Sticker,
  Trash2,
  UserRound,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { QuickReplies, loadQuickReplies } from '@/components/quick-replies';
import { statusColor, statusLabel } from '@/lib/labels';
import { connectRealtime, type RealtimeSocket } from '@/lib/realtime';
import {
  deleteConversation,
  fetchChannels,
  fetchConversation,
  fetchConversationMessages,
  fetchConversationStats,
  fetchConversations,
  markConversationRead,
  mediaUrl,
  sendConversationMessage,
  takeoverConversation,
  handoffToManager,
  returnConversationToAi,
  uploadFile,
  type ChannelRow,
  type ChatAttachment,
  type ChatMessage,
  type ConversationRow,
  type ConversationStats,
} from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';

const LeadDrawer = dynamic(
  () => import('@/components/lead-drawer').then((m) => m.LeadDrawer),
  { ssr: false },
);

const STICKERS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😢', '😭', '😡',
  '👍', '👎', '👏', '🙏', '🔥', '💯', '🎉', '❤️', '💙', '💚', '💛', '💜',
  '✅', '❌', '⭐', '🌟', '🎯', '📌', '📎', '📷', '🎥', '🎤', '🎧', '📱',
  '🐱', '🐶', '🐻', '🐼', '🦊', '🐯', '🦁', '🐸', '🦄', '🐝', '🌸', '🌈',
];

type Props = {
  token: string;
  /** Current user's id, for the «Мои» filter and the «Взять себе» button. */
  userId?: string;
  canSend?: boolean;
  /** Whether the lead card opened from a chat may reassign the manager. */
  canAssignLead?: boolean;
  onUnreadChange?: (unread: number) => void;
  /** Open this chat (from a notification or a Telegram link); the nonce re-triggers the same id. */
  openChatRequest?: { id: string; nonce: number } | null;
};

type Filter = '' | 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM';
/** «ИИ» = the assistant answers; «Менеджер» = a person handles the chat. */
type ChatMode = 'AI' | 'MANAGER';
const MODE_KEY = 'kadamedu.chats.mode';

const HANDOFF_REASON: Record<string, string> = {
  client_request: 'клиент просит менеджера',
  complaint: 'жалоба / возврат',
  payment: 'оплата, договор или скидка',
  unsure: 'ИИ не уверен',
  ai_failed: 'ИИ не смог ответить',
  limit: 'лимит ответов ИИ',
  manual: 'передан вручную',
  manager_reply: 'менеджер ответил клиенту',
  takeover: 'менеджер взял чат',
};

/** «ждёт 12 мин» / «ждёт 3 ч» for a manager chat with an unanswered client message. */
function formatWaiting(since?: string | null) {
  if (!since) return null;
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 60) return `ждёт ${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `ждёт ${hours} ч`;
  return `ждёт ${Math.floor(hours / 24)} дн`;
}

function isOverdue(since: string | null | undefined, overdueHours: number) {
  if (!since) return false;
  return Date.now() - Date.parse(since) > overdueHours * 3_600_000;
}

const CHANNEL_META: Record<string, { label: string; icon: typeof Phone; color: string; soft: string }> = {
  WHATSAPP: {
    label: 'WhatsApp',
    icon: Phone,
    color: 'bg-emerald-500',
    soft: 'text-emerald-600',
  },
  TELEGRAM: {
    label: 'Telegram',
    icon: Send,
    color: 'bg-sky-500',
    soft: 'text-sky-600',
  },
  INSTAGRAM: {
    label: 'Instagram',
    icon: Camera,
    color: 'bg-pink-500',
    soft: 'text-pink-600',
  },
};

function formatTime(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function daysAgo(date: Date) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const then = new Date(date);
  then.setHours(0, 0, 0, 0);
  return Math.round((start.getTime() - then.getTime()) / 86_400_000);
}

/** Chat list time: today → 14:05, yesterday → «вчера», this week → weekday, else 03.11.26. */
function formatListTime(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const ago = daysAgo(date);
  if (ago <= 0) return formatTime(value);
  if (ago === 1) return 'вчера';
  if (ago < 7) return date.toLocaleDateString('ru-RU', { weekday: 'short' });
  return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** Separator between days in a conversation. */
function formatDayLabel(date: Date) {
  const ago = daysAgo(date);
  if (ago <= 0) return 'Сегодня';
  if (ago === 1) return 'Вчера';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** Append messages that are not in the list yet (socket and REST may both deliver one). */
function mergeMessages(prev: ChatMessage[], incoming: ChatMessage[] = []) {
  if (!incoming.length) return prev;
  const seen = new Set(prev.map((m) => m.id));
  const next = [...prev];
  for (const msg of incoming) {
    if (seen.has(msg.id)) continue;
    seen.add(msg.id);
    next.push(msg);
  }
  return next;
}

function initials(name?: string | null) {
  const parts = (name || '?').trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

function formatLastSeen(online?: boolean, lastSeenAt?: string | null) {
  if (online) return 'в сети';
  if (!lastSeenAt) return null;
  const date = new Date(lastSeenAt);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const wasYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `был(а) в сети сегодня в ${time}`;
  if (wasYesterday) return `был(а) в сети вчера в ${time}`;
  const day = date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  return `был(а) в сети ${day} в ${time}`;
}

function ContactAvatar({
  name,
  avatarUrl,
  size = 'md',
  online,
}: {
  name?: string | null;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  online?: boolean;
}) {
  const src = mediaUrl(avatarUrl);
  const box = size === 'lg' ? 'h-24 w-24 text-3xl' : size === 'sm' ? 'h-9 w-9 text-xs' : 'h-10 w-10 text-sm';
  const [broken, setBroken] = useState(false);
  return (
    <span className={`relative inline-flex ${box} shrink-0`}>
      {src && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          className={`${box} rounded-full object-cover`}
          onError={() => setBroken(true)}
        />
      ) : (
        <span
          className={`flex ${box} items-center justify-center rounded-full bg-ink-200 font-bold text-ink-600 dark:bg-ink-200 dark:text-ink-700`}
        >
          {initials(name)}
        </span>
      )}
      {online ? (
        <span className="absolute bottom-0 left-0 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-card" />
      ) : null}
    </span>
  );
}

function ChannelBadge({ type, size = 'sm' }: { type?: string | null; size?: 'sm' | 'md' }) {
  const meta = CHANNEL_META[type ?? ''];
  if (!meta) return null;
  const Icon = meta.icon;
  const box = size === 'md' ? 'h-6 w-6' : 'h-5 w-5';
  const icon = size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3';
  return (
    <span
      title={meta.label}
      className={`inline-flex ${box} shrink-0 items-center justify-center rounded-full text-white ${meta.color}`}
    >
      <Icon className={icon} />
    </span>
  );
}

export function WazzupPanel({
  token,
  userId,
  canSend: permitted = true,
  canAssignLead = false,
  onUnreadChange,
  openChatRequest,
}: Props) {
  const [mode, setMode] = useState<ChatMode>(() => {
    if (typeof window === 'undefined') return 'AI';
    return window.localStorage.getItem(MODE_KEY) === 'MANAGER' ? 'MANAGER' : 'AI';
  });
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(true);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [items, setItems] = useState<ConversationRow[]>([]);
  const [stats, setStats] = useState<ConversationStats | null>(null);
  const [channelFilter, setChannelFilter] = useState<Filter>('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [leadDrawerId, setLeadDrawerId] = useState<string | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [active, setActive] = useState<ConversationRow | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = selectedId ? drafts[selectedId] ?? '' : '';
  function setDraft(text: string) {
    if (selectedId) setDrafts(prev => ({ ...prev, [selectedId]: text }));
  }
  function clearSentDraft(id: string) {
    setDrafts(prev => prev[id] === draft ? { ...prev, [id]: '' } : prev);
  }
  const [find, setFind] = useState<string | null>(null);
  const needle = find?.trim().toLowerCase();
  const visible = needle ? messages.filter(m => m.text?.toLowerCase().includes(needle)) : messages;
  const [wall, setWall] = useState(() => window.localStorage.getItem('crm.wall') || 'lagoon');
  const [sending, setSending] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [live, setLive] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** How the next messages change should scroll: jump to bottom, or keep position after loading older. */
  const scrollModeRef = useRef<{ mode: 'bottom' | 'keep'; prevHeight: number }>({
    mode: 'bottom',
    prevHeight: 0,
  });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  /** Set when a chat opens: scroll to the newest message once its messages are rendered. */
  const jumpToBottomRef = useRef(false);
  /** Whether the user is reading the bottom of the chat (updated on scroll). */
  const stickToBottomRef = useRef(true);
  const socketRef = useRef<RealtimeSocket | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const channelFilterRef = useRef(channelFilter);
  const searchRef = useRef(search);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const sendingLockRef = useRef(false);

  const listQueryRef = useRef({ unreadOnly, mineOnly });

  selectedIdRef.current = selectedId;
  channelFilterRef.current = channelFilter;
  searchRef.current = search;
  listQueryRef.current = { unreadOnly, mineOnly };

  // Wait for a pause in typing before searching, instead of a request per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const listQuery = useCallback(
    () => ({
      pageSize: 40,
      channelType: channelFilterRef.current || undefined,
      search: searchRef.current.trim() || undefined,
      unreadOnly: listQueryRef.current.unreadOnly || undefined,
      assignedUserId: listQueryRef.current.mineOnly && userId ? userId : undefined,
      mode: modeRef.current,
    }),
    [userId],
  );

  const refreshListSilent = useCallback(async () => {
    try {
      const [statsData, data] = await Promise.all([
        fetchConversationStats(token).catch(() => null),
        fetchConversations(token, listQuery()),
      ]);
      if (statsData) {
        setStats(statsData);
        onUnreadChange?.(statsData.unread ?? 0);
      }
      setItems(data.items);
    } catch {
      /* keep current list */
    }
  }, [token, onUnreadChange, listQuery]);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // All three in parallel: the list no longer waits for channels and stats.
      const [channelRows, statsData, data] = await Promise.all([
        fetchChannels(token).catch(() => [] as ChannelRow[]),
        fetchConversationStats(token).catch(() => null),
        fetchConversations(token, listQuery()),
      ]);
      setChannels(channelRows);
      setStats(statsData);
      if (statsData) onUnreadChange?.(statsData.unread ?? 0);
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить диалоги');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [token, channelFilter, search, unreadOnly, mineOnly, mode, onUnreadChange, listQuery]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!menuId) return;
    const onDoc = () => setMenuId(null);
    window.addEventListener('click', onDoc);
    return () => window.removeEventListener('click', onDoc);
  }, [menuId]);

  // Realtime inbox + open chat via Socket.IO
  useEffect(() => {
    const socket = connectRealtime(token);
    socketRef.current = socket;

    socket.on('connect', () => {
      setLive(true);
      const id = selectedIdRef.current;
      if (id) socket.emit('conversation:subscribe', { conversationId: id });
    });
    socket.on('disconnect', () => setLive(false));

    socket.on('message.new', (msg: ChatMessage & { conversationId?: string }) => {
      const conversationId = msg.conversationId;
      if (!conversationId || !msg.id) {
        void refreshListSilent();
        return;
      }

      if (selectedIdRef.current === conversationId) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          // Also skip near-identical outbound echo (same text + second, different id).
          if (
            msg.direction === 'OUTBOUND' &&
            prev.some(
              (m) =>
                m.direction === 'OUTBOUND' &&
                (m.text || '') === (msg.text || '') &&
                Math.abs(
                  Date.parse(m.sentAt || m.createdAt || '') -
                    Date.parse(msg.sentAt || msg.createdAt || ''),
                ) < 4000,
            )
          ) {
            return prev;
          }
          return [...prev, msg];
        });
        void markConversationRead(token, conversationId).catch(() => undefined);
      }

      setItems((prev) => {
        const idx = prev.findIndex((row) => row.id === conversationId);
        if (idx < 0) {
          void refreshListSilent();
          return prev;
        }
        const row = prev[idx];
        const next: ConversationRow = {
          ...row,
          lastMessageAt: msg.createdAt || msg.sentAt || new Date().toISOString(),
          lastMessagePreview: msg.text?.trim() || row.lastMessagePreview,
          unreadCount:
            selectedIdRef.current === conversationId
              ? 0
              : msg.direction === 'INBOUND'
                ? (row.unreadCount || 0) + 1
                : row.unreadCount,
        };
        const copy = [...prev];
        copy.splice(idx, 1);
        return [next, ...copy];
      });
    });

    socket.on(
      'message.status',
      (payload: { id?: string; conversationId?: string; status?: string }) => {
        if (!payload?.id || selectedIdRef.current !== payload.conversationId) return;
        setMessages((prev) =>
          prev.map((m) => (m.id === payload.id ? { ...m, status: payload.status || m.status } : m)),
        );
      },
    );

    socket.on(
      'conversation.updated',
      (payload: {
        id?: string;
        lastMessageAt?: string;
        unreadCount?: number;
        lastMessagePreview?: string | null;
        client?: ConversationRow['client'];
        aiEnabled?: boolean;
        aiMode?: string;
        status?: string;
        assignedUserId?: string | null;
        handoffAt?: string | null;
        handoffReason?: string | null;
        handoffSummary?: string | null;
      }) => {
        if (!payload?.id) {
          void refreshListSilent();
          return;
        }
        if (typeof payload.aiEnabled === 'boolean') {
          // The chat moved between «ИИ» and «Менеджер»: refresh list + counters, update the open chat.
          const handoff = {
            aiEnabled: payload.aiEnabled,
            ...(payload.aiMode ? { aiMode: payload.aiMode } : {}),
            ...(payload.status ? { status: payload.status } : {}),
            ...(payload.handoffAt !== undefined ? { handoffAt: payload.handoffAt } : {}),
            ...(payload.handoffReason !== undefined ? { handoffReason: payload.handoffReason } : {}),
            ...(payload.handoffSummary !== undefined ? { handoffSummary: payload.handoffSummary } : {}),
            ...(payload.assignedUserId !== undefined ? { assignedUserId: payload.assignedUserId } : {}),
          };
          if (selectedIdRef.current === payload.id) {
            setMode(payload.aiEnabled ? 'AI' : 'MANAGER');
            setActive((prev) => (prev ? { ...prev, ...handoff } : prev));
            if (payload.assignedUserId) {
              void fetchConversation(token, payload.id)
                .then((detail) => {
                  if (selectedIdRef.current === payload.id) {
                    setActive((prev) => (prev ? { ...prev, assignedUser: detail.assignedUser ?? null } : prev));
                  }
                })
                .catch(() => undefined);
            }
          }
          void refreshListSilent();
          return;
        }
        setItems((prev) => {
          const idx = prev.findIndex((row) => row.id === payload.id);
          if (idx < 0) {
            void refreshListSilent();
            return prev;
          }
          const row = prev[idx];
          const next = {
            ...row,
            ...(payload.lastMessageAt ? { lastMessageAt: payload.lastMessageAt } : {}),
            ...(payload.lastMessagePreview !== undefined
              ? { lastMessagePreview: payload.lastMessagePreview }
              : {}),
            ...(typeof payload.unreadCount === 'number' && selectedIdRef.current !== payload.id
              ? { unreadCount: payload.unreadCount }
              : {}),
            ...(payload.client ? { client: { ...row.client, ...payload.client } } : {}),
          };
          const copy = [...prev];
          copy.splice(idx, 1);
          return [next, ...copy];
        });
        if (selectedIdRef.current === payload.id && payload.client) {
          setActive((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              client: {
                id: payload.client?.id || prev.client?.id || '',
                parentName: payload.client?.parentName || prev.client?.parentName || '',
                phone: payload.client?.phone || prev.client?.phone || '',
                avatarUrl:
                  payload.client?.avatarUrl !== undefined
                    ? payload.client.avatarUrl
                    : prev.client?.avatarUrl,
                lastSeenAt:
                  payload.client?.lastSeenAt !== undefined
                    ? payload.client.lastSeenAt
                    : prev.client?.lastSeenAt,
                online:
                  payload.client?.online !== undefined
                    ? payload.client.online
                    : prev.client?.online,
              },
            };
          });
        }
      },
    );

    socket.on('conversation.deleted', (payload: { id?: string }) => {
      if (!payload?.id) return;
      setItems((prev) => prev.filter((row) => row.id !== payload.id));
      if (selectedIdRef.current === payload.id) {
        setSelectedId(null);
        setActive(null);
        setMessages([]);
      }
    });

    // Fallback poll if socket drops — light refresh of open chat + list
    const fallback = window.setInterval(() => {
      if (socket.connected) return;
      void refreshListSilent();
      const id = selectedIdRef.current;
      if (!id) return;
      void fetchConversation(token, id)
        .then((detail) => {
          if (selectedIdRef.current !== id) return;
          setActive(detail);
          // Merge, so older messages loaded with «Показать ранее» stay on screen.
          setMessages((prev) => mergeMessages(prev, detail.messages ?? []));
        })
        .catch(() => undefined);
    }, 15_000);

    return () => {
      window.clearInterval(fallback);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setLive(false);
    };
  }, [token, refreshListSilent]);

  const openChat = useCallback(
    async (id: string) => {
      const prevId = selectedIdRef.current;
      if (prevId && socketRef.current?.connected) {
        socketRef.current.emit('conversation:unsubscribe', { conversationId: prevId });
      }
      if (prevId !== id) {
        setFind(null);
        setActive(null);
        setMessages([]);
        setAttachOpen(false);
        setStickerOpen(false);
        cancelVoiceRecord();
      }
      setSelectedId(id);
      selectedIdRef.current = id;
      setProfileOpen(false);
      setQuickOpen(false);
      setChatLoading(true);
      if (socketRef.current?.connected) {
        socketRef.current.emit('conversation:subscribe', { conversationId: id });
      }
      try {
        const detail = await fetchConversation(token, id);
        if (selectedIdRef.current !== id) return;
        scrollModeRef.current = { mode: 'bottom', prevHeight: 0 };
        jumpToBottomRef.current = true;
        stickToBottomRef.current = true;
        setMode(detail.aiEnabled === false ? 'MANAGER' : 'AI');
        setActive(detail);
        setMessages(detail.messages ?? []);
        setHasMore(Boolean(detail.hasMoreMessages));
        void markConversationRead(token, id).catch(() => undefined);
        setItems((prev) =>
          prev.map((row) => (row.id === id ? { ...row, unreadCount: 0 } : row)),
        );
      } catch (err) {
        if (selectedIdRef.current === id) { setSelectedId(null); setError(err instanceof Error ? err.message : 'Не удалось открыть диалог'); }
      } finally {
        if (selectedIdRef.current === id) setChatLoading(false);
      }
    },
    [token],
  );

  // Resolve the actual inbox from the conversation, including dashboard links.
  useEffect(() => {
    if (!openChatRequest?.id) return;
    void openChat(openChatRequest.id);
  }, [openChatRequest?.id, openChatRequest?.nonce, openChat]);

  const loadOlder = useCallback(async () => {
    const id = selectedIdRef.current;
    const first = messages[0];
    if (!id || !first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await fetchConversationMessages(token, id, { before: first.id, limit: 50 });
      if (selectedIdRef.current !== id) return;
      scrollModeRef.current = { mode: 'keep', prevHeight: scrollRef.current?.scrollHeight ?? 0 };
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...page.items.filter((m) => !seen.has(m.id)), ...prev];
      });
      setHasMore(page.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить историю');
    } finally {
      setLoadingOlder(false);
    }
  }, [token, messages, loadingOlder]);

  const scrollToBottom = useCallback(() => {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, []);

  // After older messages are prepended keep the view where it was. When a chat has just been
  // opened jump to the newest message; later, follow new messages only while the user is at the bottom.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box || chatLoading) return;
    const { mode, prevHeight } = scrollModeRef.current;
    if (mode === 'keep') {
      box.scrollTop += box.scrollHeight - prevHeight;
      scrollModeRef.current = { mode: 'bottom', prevHeight: 0 };
      return;
    }
    if (jumpToBottomRef.current || stickToBottomRef.current) {
      jumpToBottomRef.current = false;
      stickToBottomRef.current = true;
      scrollToBottom();
    }
  }, [messages, selectedId, chatLoading, scrollToBottom]);

  /** Photos and videos change height as they load: keep the bottom in view if the user was there. */
  const onMediaLoad = useCallback(() => {
    if (stickToBottomRef.current) scrollToBottom();
  }, [scrollToBottom]);

  const filters: Array<{ id: Filter; label: string }> = [
    { id: '', label: 'Все' },
    { id: 'WHATSAPP', label: 'WhatsApp' },
    { id: 'TELEGRAM', label: 'Telegram' },
    { id: 'INSTAGRAM', label: 'Instagram' },
  ];

  const quickQuery = draft.startsWith('/') ? draft.slice(1) : '';
  const canSend = permitted && !!active && !chatLoading;
  const showQuick = canSend && (quickOpen || (draft.startsWith('/') && !draft.includes('\n')));

  function pickQuickReply(text: string) {
    setDraft(text);
    setQuickOpen(false);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function closeChat() {
    const prevId = selectedIdRef.current;
    if (prevId && socketRef.current?.connected) {
      socketRef.current.emit('conversation:unsubscribe', { conversationId: prevId });
    }
    selectedIdRef.current = null;
    cancelVoiceRecord();
    setSelectedId(null);
    setActive(null);
    setMessages([]);
    setProfileOpen(false);
  }

  const assignedToMe = Boolean(userId && active?.assignedUser?.id === userId);

  function askDeleteChat(id: string) {
    setMenuId(null);
    setPendingDeleteId(id);
  }

  async function confirmDeleteChat() {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setDeletingId(id);
    setError('');
    try {
      await deleteConversation(token, id);
      setPendingDeleteId(null);
      setItems((prev) => prev.filter((row) => row.id !== id));
      if (selectedIdRef.current === id) closeChat();
      void refreshListSilent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить чат');
      setPendingDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  }

  async function sendPayload(payload: {
    text?: string;
    attachments?: ChatAttachment[];
  }) {
    if (!selectedId || !canSend || sendingLockRef.current) return;
    if (!payload.text?.trim() && !(payload.attachments?.length)) return;
    sendingLockRef.current = true;
    stickToBottomRef.current = true;
    setSending(true);
    setError('');
    setAttachOpen(false);
    setStickerOpen(false);
    try {
      const result = await sendConversationMessage(token, selectedId, payload);
      if (payload.text) clearSentDraft(selectedId);
      void refreshListSilent();
      if (selectedIdRef.current !== selectedId) return;
      switchMode('MANAGER');
      setActive(prev => prev ? { ...prev, aiEnabled: false, aiMode: 'MANUAL' } : prev);
      // Merge by id — socket message.new may arrive first or second.
      setMessages((prev) => mergeMessages(prev, result.messages));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить');
    } finally {
      sendingLockRef.current = false;
      setSending(false);
    }
  }

  async function onSend(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!selectedId || !draft.trim() || !canSend || sendingLockRef.current) return;
    await sendPayload({ text: draft.trim() });
  }

  async function onPickFiles(files: FileList | null) {
    if (!files?.length || !selectedId || !canSend || sendingLockRef.current) return;
    sendingLockRef.current = true;
    setSending(true);
    setError('');
    setAttachOpen(false);
    try {
      const attachments: ChatAttachment[] = [];
      for (const file of Array.from(files)) {
        const uploaded = await uploadFile(token, file, file.name);
        attachments.push({
          url: uploaded.url,
          name: uploaded.name || file.name,
          mimeType: uploaded.mimeType || file.type,
          size: uploaded.size || file.size,
        });
      }
      const result = await sendConversationMessage(token, selectedId, {
        text: draft.trim() || undefined,
        attachments,
      });
      clearSentDraft(selectedId);
      void refreshListSilent();
      if (selectedIdRef.current !== selectedId) return;
      setMessages((prev) => mergeMessages(prev, result.messages));
      if (active?.aiEnabled !== false) {
        switchMode('MANAGER');
        // Writing to the client takes the chat from the AI («Менеджер» tab, autoreply off).
        setActive((prev) => (prev ? { ...prev, aiEnabled: false, aiMode: 'MANUAL' } : prev));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить');
    } finally {
      sendingLockRef.current = false;
      setSending(false);
    }
  }

  async function onTakeover() {
    if (!selectedId) return;
    try {
      await takeoverConversation(token, selectedId);
      if (selectedIdRef.current === selectedId) await openChat(selectedId);
      void refreshListSilent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось перехватить диалог');
    }
  }

  function switchMode(next: ChatMode) {
    if (next === mode) return;
    modeRef.current = next;
    setMode(next);
    window.localStorage.setItem(MODE_KEY, next);
  }

  async function onHandoff() {
    if (!selectedId) return;
    setHandoffBusy(true);
    try {
      await handoffToManager(token, selectedId);
      const detail = await fetchConversation(token, selectedId);
      if (selectedIdRef.current !== selectedId) return;
      setActive(detail);
      switchMode('MANAGER');
      setMessages((prev) => mergeMessages(prev, detail.messages ?? []));
      void refreshListSilent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось передать менеджеру');
    } finally {
      setHandoffBusy(false);
    }
  }

  async function onReturnToAi() {
    if (!selectedId) return;
    setHandoffBusy(true);
    try {
      await returnConversationToAi(token, selectedId);
      if (selectedIdRef.current !== selectedId) return;
      switchMode('AI');
      setActive((prev) => (prev
        ? { ...prev, aiEnabled: true, aiMode: 'AUTO', handoffAt: null, handoffReason: null, handoffSummary: null }
        : prev));
      void refreshListSilent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось вернуть чат ИИ');
    } finally {
      setHandoffBusy(false);
    }
  }

  function stopRecordTimer() {
    if (recordTimerRef.current != null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  }

  async function startVoiceRecord() {
    if (!canSend || recording || sending) return;
    setAttachOpen(false);
    setStickerOpen(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (selectedIdRef.current !== selectedId) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      recordStreamRef.current = stream;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        if (recordStreamRef.current === stream) recordStreamRef.current = null;
        void finishVoiceRecord(recorder.mimeType || 'audio/webm');
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSecs(0);
      stopRecordTimer();
      recordTimerRef.current = window.setInterval(() => {
        setRecordSecs((s) => s + 1);
      }, 1000);
    } catch {
      setError('Нет доступа к микрофону');
    }
  }

  function cancelVoiceRecord() {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;
    recorder.onstop = null;
    recorder.ondataavailable = null;
    recorder.stream.getTracks().forEach(t => t.stop());
    recordStreamRef.current = null;
    if (recorder.state !== 'inactive') recorder.stop();
    mediaRecorderRef.current = null;
    recordChunksRef.current = [];
    setRecording(false);
    setRecordSecs(0);
    stopRecordTimer();
  }

  function stopVoiceRecord() {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    recorder.stop();
    mediaRecorderRef.current = null;
    setRecording(false);
    stopRecordTimer();
  }

  async function finishVoiceRecord(mimeType: string) {
    const chunks = recordChunksRef.current;
    recordChunksRef.current = [];
    setRecordSecs(0);
    if (!chunks.length || !selectedId || !canSend) return;
    const cleanMime = (mimeType || 'audio/webm').split(';')[0]?.trim() || 'audio/webm';
    const blob = new Blob(chunks, { type: cleanMime });
    if (blob.size < 200 || sendingLockRef.current) return;
    sendingLockRef.current = true;
    setSending(true);
    setError('');
    try {
      const ext = cleanMime.includes('ogg') ? 'ogg' : 'webm';
      const uploaded = await uploadFile(
        token,
        new File([blob], `voice-${Date.now()}.${ext}`, { type: cleanMime }),
      );
      const result = await sendConversationMessage(token, selectedId, {
        attachments: [
          {
            url: uploaded.url,
            name: uploaded.name || `voice.${ext}`,
            mimeType: uploaded.mimeType || cleanMime,
            size: uploaded.size || blob.size,
          },
        ],
      });
      void refreshListSilent();
      if (selectedIdRef.current !== selectedId) return;
      switchMode('MANAGER');
      setActive(prev => prev ? { ...prev, aiEnabled: false, aiMode: 'MANUAL' } : prev);
      setMessages((prev) => mergeMessages(prev, result.messages));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить голосовое');
    } finally {
      sendingLockRef.current = false;
      setSending(false);
    }
  }

  useEffect(() => {
    return () => {
      selectedIdRef.current = null;
      stopRecordTimer();
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.onstop = null;
        recordStreamRef.current?.getTracks().forEach(t => t.stop());
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-[420px] flex-col gap-3 md:h-[calc(100dvh-2rem)] md:min-h-[560px]">
      {error ? (
        <div className="flex items-start justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
          <p>{error}</p>
          <button
            type="button"
            aria-label="Скрыть"
            onClick={() => setError('')}
            className="shrink-0 rounded-full p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      <div className="wa-shell grid min-h-0 flex-1 overflow-hidden md:grid-cols-[310px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)]">
        {/* On phones only one pane is shown: the list, or the open chat. */}
        <aside
          className={`wa-panel min-h-0 flex-col border-r border-[var(--color-line)] ${
            selectedId ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="wa-panel-soft border-b border-[var(--color-line)] px-4 py-3">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold tracking-tight text-ink-900">
                Чаты
              </h2>
              <select aria-label="Фон чата" title="Фон чата" className="rounded-lg border border-line bg-card px-2 py-1 text-xs text-ink-600" value={wall} onChange={event => {
                setWall(event.target.value);
                window.localStorage.setItem('crm.wall', event.target.value);
              }}>
                <option value="lagoon">Лагуна</option>
                <option value="sunset">Закат</option>
                <option value="paper">Бумага</option>
              </select>
              <span
                title={live ? 'Новые сообщения приходят мгновенно' : 'Переподключение…'}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-400"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-500' : 'animate-pulse bg-amber-500'}`} />
                {live ? 'онлайн' : 'подключение…'}
              </span>
            </div>
            <div className="segmented mb-3 grid w-full grid-cols-2" role="tablist" aria-label="Кто ведёт чаты">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'AI'}
                data-active={mode === 'AI'}
                onClick={() => switchMode('AI')}
                className="inline-flex items-center justify-center gap-1.5"
              >
                <Bot className="h-3.5 w-3.5" />
                ИИ
                {stats?.ai ? <span className="text-[11px] text-ink-400">{stats.ai}</span> : null}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'MANAGER'}
                data-active={mode === 'MANAGER'}
                onClick={() => switchMode('MANAGER')}
                className="inline-flex items-center justify-center gap-1.5"
              >
                <Headset className="h-3.5 w-3.5" />
                Менеджер
                {stats?.managerWaiting ? (
                  <span
                    title="Клиенты ждут ответа"
                    className="min-w-[18px] rounded-full bg-red-500 px-1.5 text-[10px] font-semibold leading-[18px] text-white"
                  >
                    {stats.managerWaiting}
                  </span>
                ) : stats?.manager ? (
                  <span className="text-[11px] text-ink-400">{stats.manager}</span>
                ) : null}
              </button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Поиск по имени или телефону"
                className="w-full rounded-lg border-0 bg-white py-2.5 pl-9 pr-3 text-sm text-ink-900 outline-none placeholder:text-ink-500 dark:bg-card dark:text-ink-900"
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {filters.map((filter) => {
                const activeFilter = channelFilter === filter.id;
                const meta = filter.id ? CHANNEL_META[filter.id] : null;
                const Icon = meta?.icon;
                return (
                  <button
                    key={filter.id || 'all'}
                    type="button"
                    onClick={() => setChannelFilter(filter.id)}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                      activeFilter ? 'wa-chip-active' : 'wa-chip hover:opacity-90'
                    }`}
                  >
                    {Icon ? <Icon className="h-3 w-3" /> : null}
                    {filter.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setUnreadOnly((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                  unreadOnly ? 'wa-chip-active' : 'wa-chip hover:opacity-90'
                }`}
              >
                <BellDot className="h-3 w-3" />
                Непрочитанные
              </button>
              {userId ? (
                <button
                  type="button"
                  onClick={() => setMineOnly((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    mineOnly ? 'wa-chip-active' : 'wa-chip hover:opacity-90'
                  }`}
                >
                  <UserRound className="h-3 w-3" />
                  Мои
                </button>
              ) : null}
            </div>
            {stats ? (
              <p className="mt-2.5 text-[11px] text-ink-500">
                {mode === 'MANAGER'
                  ? `У менеджеров ${stats.manager ?? 0} · ждут ответа ${stats.managerWaiting ?? 0}${
                      stats.managerOverdue ? ` · просрочено ${stats.managerOverdue}` : ''
                    }`
                  : `Ведёт ИИ ${stats.ai ?? 0} · непрочитано ${stats.unread}`}
              </p>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex justify-center py-16 text-ink-500">
                <LoaderCircle className="h-6 w-6 animate-spin" />
              </div>
            ) : items.length === 0 && (search || unreadOnly || mineOnly || channelFilter) ? (
              <div className="px-6 py-16 text-center">
                <Search className="mx-auto h-9 w-9 text-ink-500" />
                <p className="mt-3 text-sm font-semibold text-ink-900 dark:text-ink-900">Ничего не найдено</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setSearch('');
                    setUnreadOnly(false);
                    setMineOnly(false);
                    setChannelFilter('');
                  }}
                  className="mt-2 text-xs font-semibold text-brand-600 hover:underline"
                >
                  Сбросить фильтры
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <MessageSquare className="mx-auto h-10 w-10 text-ink-500" />
                <p className="mt-3 text-sm font-semibold text-ink-900 dark:text-ink-900">
                  {mode === 'MANAGER' ? 'Нет чатов для менеджера' : 'Пока нет диалогов'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  {mode === 'MANAGER'
                    ? 'Сюда попадают чаты, которые ИИ передал менеджеру, и те, где менеджер ответил сам.'
                    : 'Здесь чаты, на которые отвечает ИИ-ассистент. Сообщения из WhatsApp, Telegram и Instagram появятся автоматически.'}
                </p>
              </div>
            ) : (
              items.map((row) => {
                const selected = row.id === selectedId;
                const menuOpen = menuId === row.id;
                return (
                  <div
                    key={row.id}
                    className={`relative flex items-stretch border-b border-[var(--color-line)] ${
                      selected ? 'wa-row-active' : 'hover:bg-ink-50 dark:hover:bg-ink-100/55'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuId(null);
                        void openChat(row.id);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left transition"
                    >
                      <span className="relative shrink-0">
                        <ContactAvatar
                          name={row.client?.parentName}
                          avatarUrl={row.client?.avatarUrl}
                          online={row.client?.online}
                        />
                        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-white p-0.5 dark:bg-card">
                          <ChannelBadge type={row.channel?.type} />
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-ink-900">
                            {row.client?.parentName ?? 'Без имени'}
                          </span>
                          <span
                            className={`shrink-0 text-[11px] ${
                              row.unreadCount ? 'font-semibold text-brand-600' : 'text-ink-400'
                            }`}
                          >
                            {formatListTime(row.lastMessageAt)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-2">
                          <span
                            className={`truncate text-xs ${
                              row.unreadCount ? 'font-medium text-ink-800' : 'text-ink-500'
                            }`}
                          >
                            {drafts[row.id] ? <span className="text-brand-700">Черновик · {drafts[row.id]}</span> : row.lastMessagePreview || 'Нет сообщений'}
                          </span>
                          {row.unreadCount ? (
                            <span className="min-w-[20px] rounded-full bg-brand-600 px-1.5 py-0.5 text-center text-[10px] font-semibold text-white">
                              {row.unreadCount > 99 ? '99+' : row.unreadCount}
                            </span>
                          ) : null}
                        </span>
                        {row.aiEnabled === false && row.waitingSince ? (
                          <span className="mt-1 flex items-center gap-1.5 text-[10px] font-semibold">
                            {isOverdue(row.waitingSince, stats?.overdueHours ?? 24) ? (
                              <span className="rounded bg-red-600 px-1.5 py-0.5 text-white">просрочен</span>
                            ) : null}
                            <span className="text-red-600">{formatWaiting(row.waitingSince)}</span>
                          </span>
                        ) : null}
                        {row.lead || row.assignedUser ? (
                          <span className="mt-1 flex items-center gap-1.5 text-[10px] text-ink-400">
                            {row.lead ? (
                              <span className="inline-flex items-center gap-1 font-medium text-ink-500">
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ background: statusColor(row.lead.status) }}
                                />
                                {statusLabel(row.lead.status)}
                              </span>
                            ) : null}
                            {row.assignedUser ? (
                              <span className="truncate">
                                ведёт {row.assignedUser.id === userId ? 'вы' : row.assignedUser.name}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                      </span>
                    </button>

                    <div className="relative flex items-center pr-1">
                      <button
                        type="button"
                        title="Меню чата"
                        aria-label="Меню чата"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuId(menuOpen ? null : row.id);
                        }}
                        className="rounded-full p-2 text-ink-400 hover:bg-black/5 hover:text-ink-700 dark:hover:bg-white/5"
                      >
                        {deletingId === row.id ? (
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                        ) : (
                          <MoreVertical className="h-4 w-4" />
                        )}
                      </button>
                      {menuOpen ? (
                        <div className="absolute right-1 top-10 z-20 min-w-[150px] rounded-lg border border-ink-200 bg-white py-1 shadow-lg dark:border-ink-200 dark:bg-card">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              askDeleteChat(row.id);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Удалить чат
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>

        </aside>

        <section
          className={`relative min-h-0 flex-col bg-page dark:bg-page ${
            selectedId ? 'flex' : 'hidden md:flex'
          }`}
        >
          <div data-wall={wall} className="wa-wallpaper pointer-events-none absolute inset-0 opacity-100" />

          {!selectedId ? (
            <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="rounded-3xl bg-card p-6 shadow-xl shadow-indigo-900/10 -rotate-6">
                <MessageSquare className="h-10 w-10 text-brand-600" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-ink-900">Выберите диалог</h2>
              <p className="mt-1 max-w-sm text-[13px] text-ink-500">
                Здесь появится переписка с клиентом из WhatsApp, Telegram или Instagram.
              </p>
            </div>
          ) : (
            <>
              <header className="wa-panel-soft relative z-10 flex flex-wrap items-center gap-2 border-b border-[var(--color-line)] px-2 py-2.5 sm:gap-3 sm:px-4">
                <button
                  type="button"
                  aria-label="К списку чатов"
                  onClick={closeChat}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-600 hover:bg-black/5 md:hidden dark:text-ink-600"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  title="Открыть профиль"
                >
                  <span className="relative">
                    <ContactAvatar
                      size="sm"
                      name={active?.client?.parentName}
                      avatarUrl={active?.client?.avatarUrl}
                      online={active?.client?.online}
                    />
                    <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-white p-0.5 dark:bg-ink-100">
                      <ChannelBadge type={active?.channel?.type} />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-ink-900 dark:text-ink-900">
                      {active?.client?.parentName ?? 'Диалог'}
                    </span>
                    <span className="block truncate text-xs text-ink-500 dark:text-ink-500">
                      {formatLastSeen(active?.client?.online, active?.client?.lastSeenAt) ||
                        active?.client?.phone ||
                        'номер уточняется…'}
                      {!formatLastSeen(active?.client?.online, active?.client?.lastSeenAt) &&
                      active?.channel?.type
                        ? ` · ${CHANNEL_META[active.channel.type]?.label ?? active.channel.type}`
                        : ''}
                    </span>
                  </span>
                </button>
                {active?.lead ? (
                  <button
                    type="button"
                    title="Открыть карточку лида"
                    onClick={() => setLeadDrawerId(active.lead?.id ?? null)}
                    className="inline-flex max-w-[45%] shrink-0 items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-ink-900 shadow-sm hover:bg-white dark:bg-card dark:text-ink-900"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: statusColor(active.lead.status) }}
                    />
                    <span className="truncate">
                      Лид #{active.lead.number} · {statusLabel(active.lead.status)}
                    </span>
                  </button>
                ) : null}
                {assignedToMe ? (
                  <span className="hidden shrink-0 items-center gap-1 rounded-full bg-ink-100 px-3 py-1.5 text-xs font-medium text-ink-600 sm:inline-flex">
                    <UserRound className="h-3.5 w-3.5" />
                    Вы ведёте
                  </span>
                ) : (
                  <button
                    type="button"
                    title={
                      active?.assignedUser
                        ? `Сейчас ведёт: ${active.assignedUser.name}`
                        : 'Назначить диалог на себя'
                    }
                    onClick={() => void onTakeover()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-transparent bg-white/90 px-3 py-1.5 text-xs font-semibold text-ink-900 shadow-sm dark:bg-card dark:text-ink-900"
                  >
                    <UserRound className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">
                      {active?.assignedUser ? `Ведёт ${active.assignedUser.name.split(' ')[0]} · Взять себе` : 'Взять себе'}
                    </span>
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-sm" title="Поиск в переписке" aria-label="Поиск в переписке" onClick={() => setFind(find === null ? '' : null)}><Search size={16}/></button>
                {selectedId ? (
                  <button
                    type="button"
                    title="Удалить чат"
                    aria-label="Удалить чат"
                    onClick={() => askDeleteChat(selectedId)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-500/30 bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-red-600 shadow-sm dark:bg-card"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span className="hidden lg:inline">Удалить</span>
                  </button>
                ) : null}
              </header>
              {find !== null && <div className="relative z-10 flex items-center gap-2 bg-card px-3 py-2">
                <input autoFocus type="search" className="crm-input min-w-0 flex-1" placeholder="Поиск по загруженным сообщениям" value={find}
                  onKeyDown={e => { if (e.key === 'Escape') setFind(null); }} onChange={e => setFind(e.target.value)}/>
                <span className="text-xs text-ink-500">{visible.length} из {messages.length}</span>
                <button aria-label="Закрыть поиск" onClick={() => setFind(null)}><X size={18}/></button>
              </div>}

              {active ? (
                <div
                  className={`relative z-10 border-b border-[var(--color-line)] px-4 py-2 text-[13px] ${
                    active.aiEnabled === false ? 'bg-amber-50 dark:bg-amber-950/30' : 'bg-card'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {active.aiEnabled === false ? (
                      <>
                        <Headset className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                        <span className="min-w-0 flex-1 text-ink-800">
                          <span className="font-semibold">Чат у менеджера</span>
                          {active.handoffReason ? ` · ${HANDOFF_REASON[active.handoffReason] ?? active.handoffReason}` : ''}
                          {active.assignedUser ? ` · ведёт ${active.assignedUser.id === userId ? 'вы' : active.assignedUser.name}` : ' · пока никто не взял'}
                          <span className="hidden sm:inline text-ink-500"> — ИИ не отвечает клиенту</span>
                        </span>
                        {active.handoffSummary ? (
                          <button
                            type="button"
                            onClick={() => setSummaryOpen((v) => !v)}
                            className="text-xs font-semibold text-amber-800 hover:underline dark:text-amber-200"
                          >
                            {summaryOpen ? 'Скрыть сводку' : 'Сводка'}
                          </button>
                        ) : null}
                        {canSend ? (
                          <button
                            type="button"
                            disabled={handoffBusy}
                            onClick={() => void onReturnToAi()}
                            className="btn btn-secondary btn-sm"
                          >
                            {handoffBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />}
                            Вернуть ИИ
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <Bot className="h-4 w-4 shrink-0 text-brand-600" />
                        <span className="min-w-0 flex-1 text-ink-600">
                          Отвечает ИИ<span className="hidden sm:inline">. Если вы напишете клиенту, чат перейдёт к менеджеру.</span>
                        </span>
                        {canSend ? (
                          <button
                            type="button"
                            disabled={handoffBusy}
                            onClick={() => void onHandoff()}
                            className="btn btn-secondary btn-sm"
                          >
                            {handoffBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Headset className="h-3.5 w-3.5" />}
                            Передать менеджеру
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                  {active.aiEnabled === false && active.handoffSummary && summaryOpen ? (
                    <p className="mt-2 whitespace-pre-wrap rounded-lg border border-amber-200 bg-white/70 px-3 py-2 text-[12.5px] leading-relaxed text-ink-800 dark:border-amber-900/50 dark:bg-card">
                      {active.handoffSummary}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {profileOpen && active ? (
                <div className="absolute inset-0 z-30 flex justify-end bg-black/30">
                  <aside className="flex h-full w-full max-w-sm flex-col bg-white shadow-xl dark:bg-card">
                    <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3">
                      <p className="font-semibold text-ink-900">Профиль</p>
                      <button
                        type="button"
                        className="rounded-full px-2 py-1 text-sm text-ink-500 hover:bg-ink-50"
                        onClick={() => setProfileOpen(false)}
                      >
                        Закрыть
                      </button>
                    </div>
                    <div className="flex flex-1 flex-col items-center gap-3 overflow-auto px-6 py-8">
                      <ContactAvatar
                        size="lg"
                        name={active.client?.parentName}
                        avatarUrl={active.client?.avatarUrl}
                        online={active.client?.online}
                      />
                      <div className="text-center">
                        <p className="text-xl font-semibold text-ink-900">
                          {active.client?.parentName || 'Без имени'}
                        </p>
                        <p className="mt-1 text-sm text-ink-500">
                          {formatLastSeen(active.client?.online, active.client?.lastSeenAt) ||
                            CHANNEL_META[active.channel?.type || '']?.label ||
                            active.channel?.type ||
                            'Канал'}
                        </p>
                      </div>
                      <dl className="mt-4 w-full space-y-3 rounded-xl border border-ink-100 bg-ink-50/60 p-4 text-sm dark:bg-ink-100/40">
                        <div>
                          <dt className="text-xs uppercase tracking-wide text-ink-400">Имя</dt>
                          <dd className="mt-0.5 font-medium text-ink-900">
                            {active.client?.parentName || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs uppercase tracking-wide text-ink-400">Телефон</dt>
                          <dd className="mt-0.5 font-medium text-ink-900">
                            {active.client?.phone || 'ещё не определён (LID)'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs uppercase tracking-wide text-ink-400">Был(а) в сети</dt>
                          <dd className="mt-0.5 font-medium text-ink-900">
                            {formatLastSeen(active.client?.online, active.client?.lastSeenAt) ||
                              'скрыто или ещё не известно'}
                          </dd>
                        </div>
                        {active.lead ? (
                          <div>
                            <dt className="text-xs uppercase tracking-wide text-ink-400">Лид</dt>
                            <dd className="mt-0.5">
                              <button
                                type="button"
                                onClick={() => setLeadDrawerId(active.lead?.id ?? null)}
                                className="font-medium text-brand-600 hover:underline"
                              >
                                #{active.lead.number} · {statusLabel(active.lead.status)}
                                {active.lead.course?.title ? ` · ${active.lead.course.title}` : ''}
                              </button>
                            </dd>
                          </div>
                        ) : null}
                        {active.assignedUser ? (
                          <div>
                            <dt className="text-xs uppercase tracking-wide text-ink-400">Ведёт</dt>
                            <dd className="mt-0.5 font-medium text-ink-900">{active.assignedUser.name}</dd>
                          </div>
                        ) : null}
                      </dl>
                      <p className="mt-2 text-center text-xs text-ink-400">
                        Аватар и онлайн подтягиваются из WhatsApp / Telegram. Если пусто — откройте
                        чат ещё раз или дождитесь нового сообщения.
                      </p>
                    </div>
                  </aside>
                </div>
              ) : null}

              <div
                ref={scrollRef}
                onScroll={(e) => {
                  const box = e.currentTarget;
                  stickToBottomRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
                }}
                className="relative z-10 min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-3 sm:px-6"
              >
                {!chatLoading && hasMore ? (
                  <div className="flex justify-center pb-1">
                    <button
                      type="button"
                      disabled={loadingOlder}
                      onClick={() => void loadOlder()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-xs font-semibold text-ink-600 shadow-sm hover:bg-white disabled:opacity-60 dark:bg-ink-100 dark:text-ink-600"
                    >
                      {loadingOlder ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                      )}
                      Показать ранее
                    </button>
                  </div>
                ) : null}
                {chatLoading ? (
                  <div className="flex justify-center py-20 text-ink-400">
                    <LoaderCircle className="h-6 w-6 animate-spin" />
                  </div>
                ) : visible.length === 0 ? (
                  <div className="flex justify-center py-16">
                    <p className="rounded-lg bg-white/80 px-4 py-2 text-xs text-ink-500 shadow-sm dark:bg-ink-100 dark:text-ink-500">
                      {needle ? 'В загруженной переписке совпадений нет' : 'Нет сообщений в этом диалоге'}
                    </p>
                  </div>
                ) : (
                  visible.map((msg, index) => {
                    const when = new Date(msg.sentAt || msg.createdAt || '');
                    const prevMsg = visible[index - 1];
                    const prevWhen = prevMsg ? new Date(prevMsg.sentAt || prevMsg.createdAt || '') : null;
                    const newDay =
                      !Number.isNaN(when.getTime()) &&
                      (!prevWhen || Number.isNaN(prevWhen.getTime()) || dayKey(prevWhen) !== dayKey(when));
                    const mine = msg.direction === 'OUTBOUND' && !msg.isInternalNote;
                    const note = msg.isInternalNote;
                    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
                    const onlyEmoji =
                      Boolean(msg.text?.trim()) &&
                      !attachments.length &&
                      /^[\p{Extended_Pictographic}\uFE0F\u200D\s]+$/u.test(msg.text.trim());
                    return (
                      <div key={msg.id}>
                      {newDay ? (
                        <div className="sticky top-0 z-10 flex justify-center py-1.5">
                          <span className="rounded-full border border-[var(--color-line)] bg-card px-3 py-0.5 text-[11px] font-medium text-ink-500">
                            {formatDayLabel(when)}
                          </span>
                        </div>
                      ) : null}
                      <div
                        className={`flex ${mine || note ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[88%] overflow-hidden sm:max-w-[68%] rounded-2xl px-3 py-2 ${
                            note
                              ? 'rounded-br-md border border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100'
                              : mine
                                ? `wa-bubble-out rounded-br-md ${msg.aiGenerated ? 'wa-bubble-ai' : ''}`
                                : 'wa-bubble-in rounded-bl-md'
                          }`}
                        >
                          {note ? (
                            <p className="mb-0.5 text-[10px] font-bold uppercase tracking-wide opacity-70">
                              Заметка
                            </p>
                          ) : null}
                          {attachments.map((file, idx) => {
                            const src = mediaUrl(file.url) || file.url || '';
                            const mime = file.mimeType || '';
                            if (mime.startsWith('image/')) {
                              return (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  key={`${msg.id}-a-${idx}`}
                                  src={src}
                                  alt={file.name || 'фото'}
                                  loading="lazy"
                                  onLoad={onMediaLoad}
                                  className="-mx-1 mb-1 max-h-64 max-w-full rounded-md object-cover"
                                />
                              );
                            }
                            if (mime.startsWith('video/')) {
                              return (
                                <video
                                  key={`${msg.id}-a-${idx}`}
                                  src={src}
                                  controls
                                  preload="metadata"
                                  onLoadedMetadata={onMediaLoad}
                                  className="-mx-1 mb-1 max-h-64 max-w-full rounded-md"
                                />
                              );
                            }
                            if (mime.startsWith('audio/')) {
                              return (
                                <div
                                  key={`${msg.id}-a-${idx}`}
                                  className="mb-1 flex min-w-[220px] items-center gap-2 rounded-lg bg-black/5 px-2 py-1.5 dark:bg-white/5"
                                >
                                  <Mic className="h-4 w-4 shrink-0 text-emerald-600" />
                                  <audio src={src} controls className="h-8 w-full max-w-[220px]" />
                                </div>
                              );
                            }
                            return (
                              <a
                                key={`${msg.id}-a-${idx}`}
                                href={src}
                                target="_blank"
                                rel="noreferrer"
                                className="mb-1 flex items-center gap-2 rounded-lg bg-black/5 px-2.5 py-2 text-sm hover:bg-black/10 dark:bg-white/5"
                              >
                                <FileText className="h-4 w-4 shrink-0 text-sky-600" />
                                <span className="truncate">{file.name || 'Документ'}</span>
                              </a>
                            );
                          })}
                          {msg.text ? (
                            <p
                              className={`whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed ${
                                onlyEmoji ? 'text-4xl leading-none' : 'text-sm'
                              }`}
                            >
                              {msg.text}
                            </p>
                          ) : null}
                          <p
                            className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${
                              mine && !note ? 'text-white/70' : 'text-ink-400'
                            }`}
                          >
                            {mine && !note ? (
                              <span className="font-medium">{msg.aiGenerated ? 'ИИ ·' : 'Менеджер ·'}</span>
                            ) : null}
                            {formatTime(msg.sentAt || msg.createdAt)}
                            {mine && !note && msg.status === 'PENDING' ? (
                              <span className="flex items-center gap-0.5" title="Ещё не отправлено: уйдёт, когда канал будет в сети">
                                <Clock3 className="h-3 w-3" />
                                в очереди
                              </span>
                            ) : mine && !note && msg.status === 'FAILED' ? (
                              <span
                                className="flex items-center gap-0.5 rounded bg-red-500/90 px-1 text-white"
                                title="Сообщение не отправлено"
                              >
                                <AlertCircle className="h-3 w-3" />
                                не отправлено
                              </span>
                            ) : mine ? (
                              <CheckCheck
                                className={`h-3.5 w-3.5 ${
                                  msg.status === 'READ' ? (note ? 'text-sky-500' : 'text-white') : 'opacity-70'
                                }`}
                              />
                            ) : null}
                          </p>
                        </div>
                      </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              <div className="wa-composer relative z-10 px-2 py-2">
                {showQuick ? (
                  <QuickReplies
                    query={quickQuery}
                    onPick={pickQuickReply}
                    onClose={() => {
                      setQuickOpen(false);
                      if (draft.startsWith('/')) setDraft('');
                    }}
                  />
                ) : null}
                {stickerOpen ? (
                  <div className="mb-2 grid max-h-44 grid-cols-8 gap-1 overflow-y-auto rounded-xl border border-[var(--color-line)] bg-white p-2 shadow-lg dark:bg-card">
                    {STICKERS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        disabled={!canSend || sending}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-xl hover:bg-black/5 dark:hover:bg-white/5"
                        onClick={() => void sendPayload({ text: emoji })}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                ) : null}

                {attachOpen ? (
                  <div className="absolute bottom-[58px] left-3 z-20 flex flex-col gap-2">
                    {[
                      {
                        label: 'Фото',
                        color: 'bg-fuchsia-500',
                        Icon: ImageIcon,
                        onClick: () => photoInputRef.current?.click(),
                      },
                      {
                        label: 'Видео',
                        color: 'bg-rose-500',
                        Icon: Video,
                        onClick: () => videoInputRef.current?.click(),
                      },
                      {
                        label: 'Документ',
                        color: 'bg-violet-500',
                        Icon: FileText,
                        onClick: () => docInputRef.current?.click(),
                      },
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        title={item.label}
                        onClick={item.onClick}
                        className={`flex h-11 w-11 items-center justify-center rounded-full text-white shadow-lg ${item.color}`}
                      >
                        <item.Icon className="h-5 w-5" />
                      </button>
                    ))}
                  </div>
                ) : null}

                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void onPickFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    void onPickFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={docInputRef}
                  type="file"
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
                  className="hidden"
                  onChange={(e) => {
                    void onPickFiles(e.target.files);
                    e.target.value = '';
                  }}
                />

                <form onSubmit={onSend} className="flex items-end gap-1.5">
                  {recording ? (
                    <div className="flex min-h-[48px] flex-1 items-center gap-3 rounded-[24px] bg-white px-4 dark:bg-ink-100">
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                      <span className="text-sm font-medium text-ink-700 dark:text-ink-900">
                        {String(Math.floor(recordSecs / 60)).padStart(2, '0')}:
                        {String(recordSecs % 60).padStart(2, '0')}
                      </span>
                      <span className="flex-1 text-xs text-ink-400">Запись…</span>
                      <button
                        type="button"
                        title="Отмена"
                        onClick={cancelVoiceRecord}
                        className="rounded-full p-1.5 text-ink-400 hover:bg-black/5 hover:text-red-500"
                      >
                        <X className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Отправить"
                        onClick={stopVoiceRecord}
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-600 text-white"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        title="Вложение"
                        disabled={!canSend || sending}
                        onClick={() => {
                          setStickerOpen(false);
                          setAttachOpen((v) => !v);
                        }}
                        className="mb-0.5 flex h-10 w-10 items-center justify-center rounded-xl text-ink-500 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-40"
                      >
                        <Paperclip className="h-5 w-5" />
                      </button>
                      <div className="flex min-h-[44px] flex-1 items-end rounded-xl border border-[var(--color-line)] bg-ink-50 px-2 transition focus-within:border-brand-400 focus-within:bg-card">
                        <button
                          type="button"
                          title="Стикеры"
                          disabled={!canSend || sending}
                          onClick={() => {
                            setAttachOpen(false);
                            setStickerOpen((v) => !v);
                          }}
                          className="mb-1.5 flex h-9 w-9 items-center justify-center rounded-full text-ink-600 hover:bg-black/5 disabled:opacity-40 dark:text-ink-600"
                        >
                          {stickerOpen ? <Smile className="h-5 w-5" /> : <Sticker className="h-5 w-5" />}
                        </button>
                        <button
                          type="button"
                          title="Быстрые ответы"
                          disabled={!canSend}
                          onClick={() => {
                            setAttachOpen(false);
                            setStickerOpen(false);
                            setQuickOpen((v) => !v);
                          }}
                          className={`mb-1.5 flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-40 ${
                            showQuick ? 'text-amber-500' : 'text-ink-600 dark:text-ink-600'
                          }`}
                        >
                          <Zap className="h-5 w-5" />
                        </button>
                        <textarea
                          ref={textareaRef}
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          rows={1}
                          placeholder={canSend ? 'Введите сообщение' : 'Нет прав на отправку'}
                          disabled={!canSend}
                          className="max-h-32 min-h-[48px] flex-1 resize-none bg-transparent px-1 py-3 text-sm text-ink-900 outline-none dark:text-ink-900"
                          onKeyDown={(e) => {
                            if (e.key === 'Escape' && showQuick) {
                              setQuickOpen(false);
                              if (draft.startsWith('/')) setDraft('');
                              return;
                            }
                            if (e.key === 'Enter' && !e.shiftKey && draft.startsWith('/')) {
                              // «/шаблон» + Enter inserts the first matching quick reply instead of sending.
                              e.preventDefault();
                              const needle = quickQuery.trim().toLowerCase();
                              const match = loadQuickReplies().find((t) => t.toLowerCase().includes(needle));
                              if (match) pickQuickReply(match);
                              return;
                            }
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              // Submit the form once (do not also call onSend — that double-sends).
                              e.currentTarget.form?.requestSubmit();
                            }
                          }}
                        />
                      </div>
                      {draft.trim() ? (
                        <button
                          type="submit"
                          disabled={sending || !canSend}
                          className="mb-0.5 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white transition hover:bg-brand-700 disabled:opacity-50"
                        >
                          {sending ? (
                            <LoaderCircle className="h-5 w-5 animate-spin" />
                          ) : (
                            <Send className="h-5 w-5" />
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          title="Голосовое"
                          disabled={!canSend || sending}
                          onClick={() => void startVoiceRecord()}
                          className="mb-0.5 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white transition hover:bg-brand-700 disabled:opacity-50"
                        >
                          {sending ? (
                            <LoaderCircle className="h-5 w-5 animate-spin" />
                          ) : (
                            <Mic className="h-5 w-5" />
                          )}
                        </button>
                      )}
                    </>
                  )}
                </form>
              </div>
            </>
          )}
        </section>
      </div>

      {leadDrawerId ? (
        <LeadDrawer
          token={token}
          leadId={leadDrawerId}
          canAssign={canAssignLead}
          onClose={() => setLeadDrawerId(null)}
          onChanged={() => {
            const id = selectedIdRef.current;
            if (id) {
              void fetchConversation(token, id)
                .then((detail) => {
                  if (selectedIdRef.current === id) setActive(detail);
                })
                .catch(() => undefined);
            }
            void refreshListSilent();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="Удалить чат?"
        message="Чат исчезнет из CRM. Сообщения в мессенджере не удалятся."
        confirmLabel="Удалить"
        loading={Boolean(pendingDeleteId && deletingId === pendingDeleteId)}
        onCancel={() => {
          if (!deletingId) setPendingDeleteId(null);
        }}
        onConfirm={() => void confirmDeleteChat()}
      />
    </div>
  );
}
