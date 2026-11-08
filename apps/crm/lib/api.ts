/** Same-origin by default (Next rewrite → Nest) to avoid browser CORS/Failed to fetch. */
const API_URL = (process.env.NEXT_PUBLIC_API_URL || '/api/v1').replace(/\/+$/, '');

export const TOKEN_KEY = 'kadamedu_crm_access';
export const REFRESH_KEY = 'kadamedu_crm_refresh';

export type CrmUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  branchId: string | null;
  avatarUrl: string | null;
};

export type LoginResult = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: CrmUser;
};

let refreshInFlight: Promise<string | null> | null = null;

export type Lead = {
  id: string;
  number: number;
  parentName: string;
  phone: string;
  childName: string;
  childAge: number | null;
  comment: string;
  source: string;
  status: string;
  kanbanPosition: number;
  lostReason: string | null;
  branchId: string | null;
  courseId: string | null;
  managerId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  branch?: { id: string; name?: string | null } | null;
  course?: { id: string; title?: string | null; slug?: string | null } | null;
  manager?: { id: string; name: string; avatarUrl?: string | null } | null;
  client?: { id: string; parentName: string; phone: string; language?: string; tags?: string[] } | null;
  history?: Array<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    note: string;
    createdAt: string | null;
    changedBy?: { id: string; name: string } | null;
  }>;
  activities?: Array<{
    id: string;
    type: string;
    message: string;
    createdAt: string | null;
    actor?: { id: string; name: string } | null;
  }>;
};

export type BoardResponse = {
  columns: Array<{ status: string; count: number; items: Lead[] }>;
  total: number;
};

export type ClientRow = {
  id: string;
  parentName: string;
  phone: string;
  email: string | null;
  language: string;
  source: string;
  notes: string;
  tags: string[];
  branchId: string | null;
  managerId: string | null;
  createdAt: string | null;
  branch?: { id: string; name?: string | null } | null;
  manager?: { id: string; name: string; avatarUrl?: string | null } | null;
  children: Array<{ id: string; name: string; age: number | null }>;
  _count?: { leads?: number; children?: number; students?: number };
};

export type UserRow = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: string;
  branchId: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string | null;
  branch?: { id: string; name?: string | null } | null;
};

export type ConversationRow = {
  id: string;
  status: string;
  aiEnabled?: boolean;
  aiMode?: string;
  unreadCount?: number;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  channel?: { id: string; type: string; name: string } | null;
  assignedUser?: { id: string; name: string } | null;
  client?: {
    id: string;
    parentName: string;
    phone: string;
    avatarUrl?: string | null;
    lastSeenAt?: string | null;
    online?: boolean;
  } | null;
  lead?: { id: string; number: number; status: string } | null;
};

export type ChannelRow = {
  id: string;
  type: string;
  name: string;
  status: string;
  statusMessage?: string | null;
  isActive?: boolean;
  externalChannelId?: string | null;
};

export type ConversationStats = {
  open: number;
  pending: number;
  unread: number;
  unassigned: number;
};

export type Paginated<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

export type SiteCatalog = {
  branches?: Array<{ id: string; name?: string; slug?: string }>;
  courses?: Array<{ id: string; title?: string; slug?: string }>;
};

async function rawFetch(path: string, options: RequestInit & { token?: string | null } = {}) {
  const { token, headers, ...rest } = options;
  return fetch(`${API_URL}${path}`, {
    cache: 'no-store',
    ...rest,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
}

async function parseError(response: Response): Promise<string> {
  const payload = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
  return Array.isArray(payload?.message)
    ? payload.message.join(', ')
    : payload?.message || `Ошибка ${response.status}`;
}

/** Refresh access token using stored refresh token / cookie. */
export async function refreshSession(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const storedRefresh = getRefreshToken();
      const response = await rawFetch('/auth/refresh', {
        method: 'POST',
        body: JSON.stringify(storedRefresh ? { refreshToken: storedRefresh } : {}),
      });
      if (!response.ok) {
        clearToken();
        return null;
      }
      const data = (await response.json()) as LoginResult;
      if (!data.accessToken) {
        clearToken();
        return null;
      }
      setSession(data.accessToken, data.refreshToken);
      return data.accessToken;
    } catch {
      clearToken();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function api<T>(
  path: string,
  options: RequestInit & { token?: string | null; skipRefresh?: boolean } = {},
): Promise<T> {
  const { skipRefresh, ...fetchOptions } = options;
  let response: Response;
  try {
    response = await rawFetch(path, fetchOptions);
  } catch {
    throw new Error('Нет связи с API. Проверьте, что Nest запущен на :4000');
  }

  if (response.status === 401 && !skipRefresh && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const next = await refreshSession();
    if (next) {
      try {
        response = await rawFetch(path, { ...fetchOptions, token: next });
      } catch {
        throw new Error('Нет связи с API. Проверьте, что Nest запущен на :4000');
      }
    }
  }

  if (!response.ok) {
    throw new Error(await parseError(response));
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function login(email: string, password: string): Promise<LoginResult> {
  const result = await api<LoginResult>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
    skipRefresh: true,
  });
  setSession(result.accessToken, result.refreshToken);
  return result;
}

export async function logoutRequest(): Promise<void> {
  try {
    await rawFetch('/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    /* ignore */
  } finally {
    clearToken();
  }
}

export async function fetchMe(accessToken: string): Promise<CrmUser> {
  return api<CrmUser>('/auth/me', { token: accessToken });
}

/** Bootstrap CRM session: access token or silent refresh. */
export async function restoreSession(): Promise<{ token: string; user: CrmUser } | null> {
  const existing = getToken();
  if (existing) {
    try {
      const user = await fetchMe(existing);
      return { token: existing, user };
    } catch {
      /* try refresh below */
    }
  }

  const refreshed = await refreshSession();
  if (!refreshed) return null;
  try {
    const user = await fetchMe(refreshed);
    return { token: refreshed, user };
  } catch {
    clearToken();
    return null;
  }
}

export async function fetchBoard(token: string): Promise<BoardResponse> {
  return api<BoardResponse>('/leads/board', { token });
}

export async function fetchLeads(
  token: string,
  query: {
    page?: number;
    search?: string;
    status?: string;
    source?: string;
    pageSize?: number;
  } = {},
): Promise<Paginated<Lead>> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.search) params.set('search', query.search);
  if (query.status) params.set('status', query.status);
  if (query.source) params.set('source', query.source);
  params.set('pageSize', String(query.pageSize ?? 50));
  const qs = params.toString();
  return api<Paginated<Lead>>(`/leads${qs ? `?${qs}` : ''}`, { token });
}

export async function fetchLead(token: string, id: string): Promise<Lead> {
  return api<Lead>(`/leads/${id}`, { token });
}

export async function moveLead(
  token: string,
  id: string,
  status: string,
  position: number,
): Promise<Lead> {
  return api<Lead>(`/leads/${id}/move`, {
    method: 'PATCH',
    token,
    body: JSON.stringify({ status, position }),
  });
}

export async function updateLeadStatus(
  token: string,
  id: string,
  status: string,
  note?: string,
): Promise<Lead> {
  return api<Lead>(`/leads/${id}/status`, {
    method: 'PATCH',
    token,
    body: JSON.stringify({ status, note }),
  });
}

export async function assignLead(
  token: string,
  id: string,
  managerId: string | null,
): Promise<Lead> {
  return api<Lead>(`/leads/${id}/assign`, {
    method: 'PATCH',
    token,
    body: JSON.stringify({ managerId }),
  });
}

export async function commentLead(token: string, id: string, text: string): Promise<Lead> {
  return api<Lead>(`/leads/${id}/comments`, {
    method: 'POST',
    token,
    body: JSON.stringify({ text }),
  });
}

export async function deleteLead(token: string, id: string): Promise<{ ok?: boolean } | void> {
  return api(`/leads/${id}`, { method: 'DELETE', token });
}

export async function createLead(
  token: string,
  body: {
    parentName: string;
    phone: string;
    childName: string;
    childAge: number;
    courseId: string;
    branchId: string;
    comment?: string;
    source?: string;
    managerId?: string | null;
  },
): Promise<Lead> {
  return api<Lead>('/leads', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

export async function fetchClients(
  token: string,
  query: { page?: number; search?: string; pageSize?: number } = {},
): Promise<Paginated<ClientRow>> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.search) params.set('search', query.search);
  params.set('pageSize', String(query.pageSize ?? 50));
  const qs = params.toString();
  return api<Paginated<ClientRow>>(`/clients${qs ? `?${qs}` : ''}`, { token });
}

export async function fetchUsers(
  token: string,
  query: { page?: number; search?: string } = {},
): Promise<Paginated<UserRow>> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.search) params.set('search', query.search);
  params.set('pageSize', '50');
  const qs = params.toString();
  return api<Paginated<UserRow>>(`/users${qs ? `?${qs}` : ''}`, { token });
}

export async function fetchManagers(token: string) {
  return api<Array<{ id: string; name: string; email: string; branchId: string | null }>>(
    '/users/managers',
    { token },
  );
}

export async function createUser(
  token: string,
  body: {
    email: string;
    name: string;
    password: string;
    role: string;
    phone?: string;
    branchId?: string | null;
  },
): Promise<UserRow> {
  return api<UserRow>('/users', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

export async function updateUser(
  token: string,
  id: string,
  body: {
    name?: string;
    phone?: string | null;
    role?: string;
    branchId?: string | null;
    isActive?: boolean;
  },
): Promise<UserRow> {
  return api<UserRow>(`/users/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify(body),
  });
}

export async function resetUserPassword(
  token: string,
  id: string,
  newPassword: string,
): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(`/users/${id}/reset-password`, {
    method: 'POST',
    token,
    body: JSON.stringify({ newPassword }),
  });
}

export type ChatAttachment = {
  url?: string;
  name?: string;
  mimeType?: string;
  size?: number;
};

export type ChatMessage = {
  id: string;
  conversationId?: string;
  direction: string;
  type?: string;
  text: string;
  status?: string;
  isInternalNote?: boolean;
  attachments?: ChatAttachment[] | null;
  createdAt: string | null;
  sentAt?: string | null;
  senderUser?: { id: string; name: string } | null;
};

export type ConversationDetail = ConversationRow & {
  messages?: ChatMessage[];
  hasMoreMessages?: boolean;
};

export type IntegrationChannelStatus = {
  type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM';
  configured: boolean;
  provider?: string | null;
  keyHint: string | null;
  greenApi?: {
    apiUrl: string;
    mediaUrl?: string;
    idInstance: string;
    apiTokenInstance: string;
  } | null;
  total: number;
  connected: number;
  channels: ChannelRow[];
};

export type WazzupStatus = {
  configured: boolean;
  baseUrl: string;
  keyHint: string;
  webhookUrl: string;
  webhookError?: string | null;
  byType?: IntegrationChannelStatus[];
  channelList?: ChannelRow[];
  channels: { total: number; connected: number; error: number };
};

export async function fetchConversations(
  token: string,
  query: {
    page?: number;
    channelId?: string;
    channelType?: string;
    pageSize?: number;
    search?: string;
  } = {},
): Promise<Paginated<ConversationRow>> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.channelId) params.set('channelId', query.channelId);
  if (query.channelType) params.set('channelType', query.channelType);
  if (query.search) params.set('search', query.search);
  params.set('pageSize', String(query.pageSize ?? 50));
  const qs = params.toString();
  return api<Paginated<ConversationRow>>(`/conversations${qs ? `?${qs}` : ''}`, { token });
}

export async function fetchConversation(
  token: string,
  id: string,
): Promise<ConversationDetail> {
  return api<ConversationDetail>(`/conversations/${id}`, { token });
}

export async function fetchConversationMessages(
  token: string,
  id: string,
): Promise<{ items: ChatMessage[]; hasMore: boolean }> {
  return api<{ items: ChatMessage[]; hasMore: boolean }>(
    `/conversations/${id}/messages?limit=80`,
    { token },
  );
}

export async function sendConversationMessage(
  token: string,
  id: string,
  payload:
    | string
    | {
        text?: string;
        isInternalNote?: boolean;
        attachments?: ChatAttachment[];
      },
  isInternalNote = false,
): Promise<{ messages: ChatMessage[] }> {
  const body =
    typeof payload === 'string'
      ? { text: payload, isInternalNote }
      : {
          text: payload.text,
          isInternalNote: payload.isInternalNote ?? false,
          attachments: payload.attachments,
        };
  return api<{ messages: ChatMessage[] }>(`/conversations/${id}/messages`, {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

export async function uploadFile(
  token: string,
  file: File | Blob,
  fileName?: string,
): Promise<{ url: string; path: string; name: string; mimeType: string; size: number }> {
  const form = new FormData();
  const name = fileName || (file instanceof File ? file.name : 'file');
  form.append('file', file, name);
  const response = await fetch(`${API_URL}/uploads`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${token}`,
      'Cache-Control': 'no-cache',
    },
    body: form,
  });
  if (!response.ok) {
    const message = await parseError(response);
    throw new Error(message);
  }
  return response.json();
}

export async function markConversationRead(token: string, id: string) {
  return api<{ ok: boolean }>(`/conversations/${id}/read`, { method: 'POST', token });
}

export async function takeoverConversation(token: string, id: string) {
  return api<ConversationRow>(`/conversations/${id}/takeover`, { method: 'POST', token });
}

export async function deleteConversation(token: string, id: string) {
  return api<{ ok: boolean; id: string }>(`/conversations/${id}`, { method: 'DELETE', token });
}

export async function fetchConversationStats(token: string): Promise<ConversationStats> {
  return api<ConversationStats>('/conversations/stats', { token });
}

export async function fetchChannels(token: string): Promise<ChannelRow[]> {
  return api<ChannelRow[]>('/channels', { token });
}

export type MessagingChannelStatus = {
  type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM';
  provider: 'baileys' | 'gramjs' | 'meta' | null;
  state: 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'ERROR';
  statusMessage: string | null;
  accountLabel: string | null;
  channelId: string | null;
  qrSupported: boolean;
  oauthSupported: boolean;
  ready: boolean;
  hint: string | null;
  qr?: string | null;
  qrDataUrl?: string | null;
};

export type MessagingStatus = {
  channels: MessagingChannelStatus[];
  disclaimer: string;
};

export async function fetchMessagingStatus(token: string): Promise<MessagingStatus> {
  return api<MessagingStatus>('/messaging/status', { token });
}

export async function connectMessaging(
  token: string,
  type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM',
) {
  return api<{ channelId: string; oauthUrl?: string }>('/messaging/connect', {
    method: 'POST',
    token,
    body: JSON.stringify({ type }),
  });
}

export async function disconnectMessaging(
  token: string,
  type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM',
) {
  return api<{ ok?: boolean }>('/messaging/disconnect', {
    method: 'POST',
    token,
    body: JSON.stringify({ type }),
  });
}

export async function reconnectMessaging(
  token: string,
  type: 'WHATSAPP' | 'TELEGRAM' | 'INSTAGRAM',
) {
  return api<{ channelId: string; oauthUrl?: string }>('/messaging/reconnect', {
    method: 'POST',
    token,
    body: JSON.stringify({ type }),
  });
}

export async function fetchInstagramOAuthUrl(token: string) {
  return api<{ url: string }>('/messaging/instagram/oauth-url', { token });
}

export async function fetchWhatsAppQr(token: string) {
  return api<{
    qr: string | null;
    qrDataUrl?: string | null;
    state: string;
    accountLabel: string | null;
  }>('/messaging/whatsapp/qr', { token });
}

export function getWsUrl() {
  if (typeof window === 'undefined') return process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:4000';
  return process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:4000';
}

export async function fetchSiteCatalog(): Promise<SiteCatalog> {
  return api<SiteCatalog>('/public/site?locale=ru');
}

export function getApiUrl() {
  return API_URL;
}

/** Absolute URL for /uploads/... or passthrough for http(s)/data URLs. */
export function mediaUrl(path?: string | null): string | null {
  if (!path) return null;
  if (/^(https?:|data:)/i.test(path)) return path;
  const origin = getWsUrl().replace(/\/+$/, '');
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}

export function getToken() {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function getRefreshToken() {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(REFRESH_KEY);
}

export function setToken(token: string) {
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function setSession(accessToken: string, refreshToken?: string | null) {
  window.localStorage.setItem(TOKEN_KEY, accessToken);
  if (refreshToken) window.localStorage.setItem(REFRESH_KEY, refreshToken);
}

export function clearToken() {
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_KEY);
}
