'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCheck,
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
} from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import {
  deleteConversation,
  fetchChannels,
  fetchConversation,
  fetchConversationStats,
  fetchConversations,
  getWsUrl,
  markConversationRead,
  mediaUrl,
  sendConversationMessage,
  takeoverConversation,
  uploadFile,
  type ChannelRow,
  type ChatAttachment,
  type ChatMessage,
  type ConversationRow,
  type ConversationStats,
} from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';

const STICKERS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😢', '😭', '😡',
  '👍', '👎', '👏', '🙏', '🔥', '💯', '🎉', '❤️', '💙', '💚', '💛', '💜',
  '✅', '❌', '⭐', '🌟', '🎯', '📌', '📎', '📷', '🎥', '🎤', '🎧', '📱',
  '🐱', '🐶', '🐻', '🐼', '🦊', '🐯', '🦁', '🐸', '🦄', '🐝', '🌸', '🌈',
];

type Props = {
  token: string;
  canSend?: boolean;
  onUnreadChange?: (unread: number) => void;
};

type Filter = '' | 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM';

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
  const box = size === 'lg' ? 'h-24 w-24 text-3xl' : size === 'sm' ? 'h-10 w-10 text-sm' : 'h-12 w-12 text-sm';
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
          className={`flex ${box} items-center justify-center rounded-full bg-[#dfe5e7] font-bold text-[#54656f] dark:bg-ink-200 dark:text-ink-700`}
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

export function WazzupPanel({ token, canSend = true, onUnreadChange }: Props) {
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [items, setItems] = useState<ConversationRow[]>([]);
  const [stats, setStats] = useState<ConversationStats | null>(null);
  const [channelFilter, setChannelFilter] = useState<Filter>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [active, setActive] = useState<ConversationRow | null>(null);
  const [draft, setDraft] = useState('');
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
  const socketRef = useRef<Socket | null>(null);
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

  selectedIdRef.current = selectedId;
  channelFilterRef.current = channelFilter;
  searchRef.current = search;

  const refreshListSilent = useCallback(async () => {
    try {
      const [statsData, data] = await Promise.all([
        fetchConversationStats(token).catch(() => null),
        fetchConversations(token, {
          pageSize: 80,
          channelType: channelFilterRef.current || undefined,
          search: searchRef.current.trim() || undefined,
        }),
      ]);
      if (statsData) {
        setStats(statsData);
        onUnreadChange?.(statsData.unread ?? 0);
      }
      setItems(data.items);
    } catch {
      /* keep current list */
    }
  }, [token, onUnreadChange]);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [channelRows, statsData] = await Promise.all([
        fetchChannels(token).catch(() => [] as ChannelRow[]),
        fetchConversationStats(token).catch(() => null),
      ]);
      setChannels(channelRows);
      setStats(statsData);
      if (statsData) onUnreadChange?.(statsData.unread ?? 0);

      const data = await fetchConversations(token, {
        pageSize: 80,
        channelType: channelFilter || undefined,
        search: search.trim() || undefined,
      });
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить диалоги');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [token, channelFilter, search, onUnreadChange]);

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
    const socket = io(`${getWsUrl()}/realtime`, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 50,
    });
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
      }) => {
        if (!payload?.id) {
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
          setActive(detail);
          setMessages(detail.messages ?? []);
        })
        .catch(() => undefined);
    }, 8000);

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
      setSelectedId(id);
      setProfileOpen(false);
      setChatLoading(true);
      if (socketRef.current?.connected) {
        socketRef.current.emit('conversation:subscribe', { conversationId: id });
      }
      try {
        const detail = await fetchConversation(token, id);
        setActive(detail);
        setMessages(detail.messages ?? []);
        void markConversationRead(token, id).catch(() => undefined);
        setItems((prev) =>
          prev.map((row) => (row.id === id ? { ...row, unreadCount: 0 } : row)),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Не удалось открыть диалог');
      } finally {
        setChatLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, selectedId]);

  const filters = useMemo(() => {
    const counts = {
      ALL: items.length,
      WHATSAPP: 0,
      TELEGRAM: 0,
      INSTAGRAM: 0,
    };
    // counts from channels list for filter chips — use channel catalog + current list
    for (const row of channels) {
      if (row.type in counts) counts[row.type as keyof typeof counts] += 0;
    }
    return [
      { id: '' as Filter, label: 'Все' },
      { id: 'WHATSAPP' as Filter, label: 'WhatsApp' },
      { id: 'TELEGRAM' as Filter, label: 'Telegram' },
      { id: 'INSTAGRAM' as Filter, label: 'Instagram' },
    ];
  }, [channels, items.length]);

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
      if (selectedId === id) {
        setSelectedId(null);
        setActive(null);
        setMessages([]);
      }
      await loadList();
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
    setSending(true);
    setError('');
    setAttachOpen(false);
    setStickerOpen(false);
    try {
      const result = await sendConversationMessage(token, selectedId, payload);
      setDraft('');
      // Merge by id — socket message.new may arrive first or second.
      setMessages((prev) => {
        const incoming = result.messages ?? [];
        if (!incoming.length) return prev;
        const next = [...prev];
        for (const msg of incoming) {
          if (next.some((m) => m.id === msg.id)) continue;
          next.push(msg);
        }
        return next;
      });
      await loadList();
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
    if (!files?.length || !selectedId || !canSend) return;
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
      setDraft('');
      setMessages((prev) => [...prev, ...(result.messages ?? [])]);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить');
    } finally {
      setSending(false);
    }
  }

  async function onTakeover() {
    if (!selectedId) return;
    try {
      await takeoverConversation(token, selectedId);
      await openChat(selectedId);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось перехватить диалог');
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
        recordStreamRef.current?.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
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
    recorder.onstop = () => {
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
    };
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
    if (blob.size < 200) return;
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
      setMessages((prev) => [...prev, ...(result.messages ?? [])]);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить голосовое');
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    return () => {
      stopRecordTimer();
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  return (
    <div className="flex h-[calc(100vh-1.5rem)] min-h-[560px] flex-col gap-3">
      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      ) : null}

      <div className="wa-shell grid min-h-0 flex-1 overflow-hidden md:grid-cols-[360px_1fr]">
        <aside className="wa-panel flex min-h-0 flex-col border-r border-[#d1d7db] dark:border-[#222d34]">
          <div className="wa-panel-soft border-b border-[#e9edef] px-4 py-3 dark:border-[#222d34]">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[22px] font-semibold tracking-tight text-[#111b21] dark:text-[#e9edef]">
                Чаты
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[10px] font-semibold ${
                  live
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-[#00a884]'
                    : 'bg-amber-500/15 text-amber-600'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-[#00a884]' : 'bg-amber-500'}`} />
                {live ? 'онлайн' : 'сеть…'}
              </span>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8696a0]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск или новый чат"
                className="w-full rounded-lg border-0 bg-white py-2.5 pl-9 pr-3 text-sm text-[#111b21] outline-none placeholder:text-[#8696a0] dark:bg-[#111b21] dark:text-[#e9edef]"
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
            </div>
            {stats ? (
              <p className="mt-2.5 text-[11px] text-[#8696a0]">
                Открыто {stats.open} · непрочитано {stats.unread}
              </p>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex justify-center py-16 text-[#8696a0]">
                <LoaderCircle className="h-6 w-6 animate-spin" />
              </div>
            ) : items.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <MessageSquare className="mx-auto h-10 w-10 text-[#8696a0]" />
                <p className="mt-3 text-sm font-semibold text-[#111b21] dark:text-[#e9edef]">Пока нет диалогов</p>
                <p className="mt-1 text-xs leading-relaxed text-[#8696a0]">
                  Подключите WhatsApp / Telegram / Instagram в меню «ключ» слева внизу.
                  После сканирования QR (или Meta OAuth) входящие появятся здесь.
                </p>
              </div>
            ) : (
              items.map((row) => {
                const selected = row.id === selectedId;
                const menuOpen = menuId === row.id;
                return (
                  <div
                    key={row.id}
                    className={`relative flex items-stretch border-b border-[#f0f2f5] dark:border-[#222d34]/40 ${
                      selected ? 'wa-row-active' : 'hover:bg-[#f5f6f6] dark:hover:bg-[#202c33]/55'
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
                          <span className="shrink-0 text-[11px] text-ink-400">
                            {formatTime(row.lastMessageAt)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-2">
                          <span className="truncate text-xs text-ink-500">
                            {row.lastMessagePreview || 'Нет сообщений'}
                          </span>
                          {row.unreadCount ? (
                            <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                              {row.unreadCount}
                            </span>
                          ) : null}
                        </span>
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

          <div className="wa-panel-soft flex items-center justify-center gap-3 border-t border-[#e9edef] px-3 py-2.5 dark:border-[#222d34]">
            {(['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'] as const).map((type) => {
              const meta = CHANNEL_META[type];
              const Icon = meta.icon;
              const activeFilter = channelFilter === type;
              const hasChannel = channels.some((c) => c.type === type);
              return (
                <button
                  key={type}
                  type="button"
                  title={meta.label}
                  onClick={() => setChannelFilter(activeFilter ? '' : type)}
                  className={`flex h-9 w-9 items-center justify-center rounded-full text-white shadow-md transition ${meta.color} ${
                    activeFilter ? 'ring-2 ring-[#00a884] ring-offset-2 ring-offset-transparent dark:ring-offset-[#111b21]' : ''
                  } ${hasChannel ? 'opacity-100' : 'opacity-40'}`}
                >
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
          </div>
        </aside>

        <section className="relative flex min-h-0 flex-col bg-[#efeae2] dark:bg-[#0b141a]">
          <div className="wa-wallpaper pointer-events-none absolute inset-0 opacity-100" />

          {!selectedId ? (
            <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="rounded-full bg-white/80 p-6 shadow-[0_8px_30px_rgba(11,20,26,0.12)] dark:bg-[#202c33]/90">
                <MessageSquare className="h-14 w-14 text-[#00a884]" />
              </div>
              <h2 className="mt-5 text-2xl font-semibold text-[#111b21] dark:text-[#e9edef]">KADAMEDU Чаты</h2>
              <p className="mt-2 max-w-md text-sm text-[#667781] dark:text-[#8696a0]">
                Выберите диалог слева. Сообщения, голос, фото и стикеры — как в WhatsApp.
              </p>
            </div>
          ) : (
            <>
              <header className="wa-panel-soft relative z-10 flex items-center gap-3 border-b border-[#d1d7db] px-4 py-2.5 dark:border-[#222d34]">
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
                    <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-white p-0.5 dark:bg-[#202c33]">
                      <ChannelBadge type={active?.channel?.type} />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-[#111b21] dark:text-[#e9edef]">
                      {active?.client?.parentName ?? 'Диалог'}
                    </span>
                    <span className="block truncate text-xs text-[#667781] dark:text-[#8696a0]">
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
                <button
                  type="button"
                  onClick={() => void onTakeover()}
                  className="inline-flex items-center gap-1 rounded-full border border-transparent bg-white/90 px-3 py-1.5 text-xs font-semibold text-[#111b21] shadow-sm dark:bg-[#111b21] dark:text-[#e9edef]"
                >
                  <UserRound className="h-3.5 w-3.5" />
                  Взять себе
                </button>
                {selectedId ? (
                  <button
                    type="button"
                    title="Удалить чат"
                    onClick={() => askDeleteChat(selectedId)}
                    className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-white/90 px-3 py-1.5 text-xs font-semibold text-red-600 shadow-sm dark:bg-[#111b21]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Удалить
                  </button>
                ) : null}
              </header>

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
                            <dd className="mt-0.5 font-medium text-ink-900">
                              #{active.lead.number} · {active.lead.status}
                            </dd>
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

              <div className="relative z-10 min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-3">
                {chatLoading ? (
                  <div className="flex justify-center py-20 text-ink-400">
                    <LoaderCircle className="h-6 w-6 animate-spin" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex justify-center py-16">
                    <p className="rounded-lg bg-white/80 px-4 py-2 text-xs text-ink-500 shadow-sm dark:bg-[#202c33] dark:text-[#8696a0]">
                      Нет сообщений в этом диалоге
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const mine = msg.direction === 'OUTBOUND' && !msg.isInternalNote;
                    const note = msg.isInternalNote;
                    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
                    const onlyEmoji =
                      Boolean(msg.text?.trim()) &&
                      !attachments.length &&
                      /^[\p{Extended_Pictographic}\uFE0F\u200D\s]+$/u.test(msg.text.trim());
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${mine || note ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[78%] overflow-hidden rounded-lg px-2.5 py-1.5 shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] ${
                            note
                              ? 'bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100'
                              : mine
                                ? 'wa-bubble-out rounded-tr-none'
                                : 'wa-bubble-in rounded-tl-none'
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
                              className={`whitespace-pre-wrap leading-relaxed ${
                                onlyEmoji ? 'text-4xl leading-none' : 'text-sm'
                              }`}
                            >
                              {msg.text}
                            </p>
                          ) : null}
                          <p
                            className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${
                              mine ? 'text-ink-500/80 dark:text-white/55' : 'text-ink-400'
                            }`}
                          >
                            {formatTime(msg.sentAt || msg.createdAt)}
                            {mine ? (
                              <CheckCheck
                                className={`h-3.5 w-3.5 ${
                                  msg.status === 'READ' ? 'text-sky-500' : 'opacity-70'
                                }`}
                              />
                            ) : null}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              <div className="wa-composer relative z-10 px-2 py-2">
                {stickerOpen ? (
                  <div className="mb-2 grid max-h-44 grid-cols-8 gap-1 overflow-y-auto rounded-xl border border-[#d1d7db] bg-white p-2 shadow-lg dark:border-[#222d34] dark:bg-[#111b21]">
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
                    <div className="flex min-h-[48px] flex-1 items-center gap-3 rounded-[24px] bg-white px-4 dark:bg-[#2a3942]">
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                      <span className="text-sm font-medium text-ink-700 dark:text-[#e9edef]">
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
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600 text-white"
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
                        className="mb-0.5 flex h-11 w-11 items-center justify-center rounded-full text-[#54656f] hover:bg-black/5 disabled:opacity-40 dark:text-[#aebac1]"
                      >
                        <Paperclip className="h-5 w-5" />
                      </button>
                      <div className="flex min-h-[48px] flex-1 items-end rounded-[24px] bg-white px-2 dark:bg-[#2a3942]">
                        <button
                          type="button"
                          title="Стикеры"
                          disabled={!canSend || sending}
                          onClick={() => {
                            setAttachOpen(false);
                            setStickerOpen((v) => !v);
                          }}
                          className="mb-1.5 flex h-9 w-9 items-center justify-center rounded-full text-[#54656f] hover:bg-black/5 disabled:opacity-40 dark:text-[#aebac1]"
                        >
                          {stickerOpen ? <Smile className="h-5 w-5" /> : <Sticker className="h-5 w-5" />}
                        </button>
                        <textarea
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          rows={1}
                          placeholder={canSend ? 'Введите сообщение' : 'Нет прав на отправку'}
                          disabled={!canSend}
                          className="max-h-32 min-h-[48px] flex-1 resize-none bg-transparent px-1 py-3 text-sm text-ink-900 outline-none dark:text-[#e9edef]"
                          onKeyDown={(e) => {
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
                          className="mb-0.5 flex h-11 w-11 items-center justify-center rounded-full bg-[#00a884] text-white disabled:opacity-50"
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
                          className="mb-0.5 flex h-11 w-11 items-center justify-center rounded-full bg-[#00a884] text-white disabled:opacity-50"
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
