/** Same-origin by default (CRM Worker proxy → API v2) to avoid browser CORS/Failed to fetch. */
const API_URL = (process.env.NEXT_PUBLIC_API_URL || '/api/v1').replace(/\/+$/, '');
/**
 * The browser may call the API origin directly (saves the CRM Worker proxy hop). Auth is a
 * Bearer token, not cookies, so cross-origin calls send no credentials.
 */
const API_CREDENTIALS: RequestCredentials = /^https?:\/\//i.test(API_URL) ? 'omit' : 'include';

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
  paymentPath?: string | null;
  lostReason: string | null;
  lostReasonCode?: string | null;
  wonReasonCode?: string | null;
  lastParentMessageAt?: string | null;
  doNotContact?: boolean;
  handoffAt?: string | null;
  nextActionAt?: string | null;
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
  /** Card fields used by «Рассылки». */
  childName?: string | null;
  direction?: string | null;
  monthlyFee?: number | null;
  broadcastOptOut?: boolean;
};

export type ClientCardUpdate = {
  parentName?: string;
  childName?: string | null;
  direction?: string | null;
  monthlyFee?: number | null;
  language?: 'RU' | 'KK' | 'EN';
  broadcastOptOut?: boolean;
};

export async function updateClient(token: string, id: string, value: ClientCardUpdate) {
  return api<ClientRow>(`/clients/${id}`, { method: 'PATCH', token, body: JSON.stringify(value) });
}

export async function deleteClient(token: string, id: string) {
  return api<{ ok: true }>(`/clients/${encodeURIComponent(id)}`, { method: 'DELETE', token });
}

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
  assignedUser?: { id: string; name: string; avatarUrl?: string | null } | null;
  assignedUserId?: string | null;
  /** «Менеджер» tab: when / why the chat went to a person, and the AI's summary for them. */
  handoffAt?: string | null;
  handoffReason?: string | null;
  handoffSummary?: string | null;
  /** Oldest client message no person has answered yet (manager chats only). */
  waitingSince?: string | null;
  client?: {
    id: string;
    parentName: string;
    phone: string;
    avatarUrl?: string | null;
    lastSeenAt?: string | null;
    online?: boolean;
  } | null;
  lead?: {
    id: string;
    number: number;
    status: string;
    course?: { id: string; title?: string | null } | null;
  } | null;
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
  /** Chats the AI handles («ИИ» tab). */
  ai?: number;
  /** Chats with a manager («Менеджер» tab). */
  manager?: number;
  /** Manager chats where the client's last message is still unanswered. */
  managerWaiting?: number;
  managerOverdue?: number;
  overdueHours?: number;
};

export type Paginated<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

export type SiteCatalog = {
  settings?: {
    orgName?: string | null;
    tagline?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
    telegram?: string | null;
    instagram?: string | null;
  } | null;
  branches?: Array<{ id: string; name?: string; slug?: string; city?: string | null }>;
  courses?: Array<{
    id: string;
    title?: string;
    slug?: string;
    programs?: Array<{ id: string; title?: string }>;
  }>;
  teachers?: Array<{ id: string; name?: string }>;
  testimonials?: Array<{ id: string }>;
  faq?: Array<{ id: string; question?: string }>;
};

async function rawFetch(path: string, options: RequestInit & { token?: string | null } = {}) {
  const { token, headers, ...rest } = options;
  return fetch(`${API_URL}${path}`, {
    cache: 'no-store',
    ...rest,
    credentials: API_CREDENTIALS,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
}

async function parseError(response: Response): Promise<string> {
  const payload = (await response.json().catch(() => null)) as {
    message?: string | string[];
    error?: { message?: string | string[] };
  } | null;
  const message = payload?.error?.message ?? payload?.message;
  return Array.isArray(message)
    ? message.join(', ')
    : message || `Ошибка ${response.status}`;
}

/** Refresh access token using stored refresh token / cookie. */
export async function refreshSession(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const storedRefresh = getRefreshToken();
      // Avoid POST /auth/refresh with {} — API validates refreshToken as required (400).
      if (!storedRefresh) {
        clearToken();
        return null;
      }
      const response = await rawFetch('/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: storedRefresh }),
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
    throw new Error('Нет связи с API. Проверьте сетевое подключение и адрес API.');
  }

  if (response.status === 401 && !skipRefresh && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const next = await refreshSession();
    if (next) {
      try {
        response = await rawFetch(path, { ...fetchOptions, token: next });
      } catch {
        throw new Error('Нет связи с API. Проверьте сетевое подключение и адрес API.');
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

export async function updateOwnPassword(token: string, password: string): Promise<void> {
  await api<{ ok: boolean }>('/auth/password', {
    method: 'POST',
    token,
    body: JSON.stringify({ password }),
  });
}

export async function logoutRequest(): Promise<void> {
  try {
    await rawFetch('/auth/logout', { method: 'POST', token: getToken(), body: '{}' });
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

/** Column counts only — use on dashboard instead of full kanban payload. */
export async function fetchBoardSummary(token: string): Promise<BoardResponse> {
  return api<BoardResponse>('/leads/board-summary', { token });
}

export async function fetchLeads(
  token: string,
  query: {
    page?: number;
    search?: string;
    status?: string;
    source?: string;
    managerId?: string;
    branchId?: string;
    pageSize?: number;
  } = {},
): Promise<Paginated<Lead>> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.search) params.set('search', query.search);
  if (query.status) params.set('status', query.status);
  if (query.source) params.set('source', query.source);
  if (query.managerId) params.set('managerId', query.managerId);
  if (query.branchId) params.set('branchId', query.branchId);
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

/** Set or clear the date of the next contact with the lead (reminder). */
export async function setLeadNextAction(
  token: string,
  id: string,
  nextActionAt: string | null,
): Promise<Lead> {
  return api<Lead>(`/leads/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify({ nextActionAt }),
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
  /** Written by the AI assistant (replies and «Рассылки» reminders). */
  aiGenerated?: boolean;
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
    unreadOnly?: boolean;
    assignedUserId?: string;
    mode?: 'AI' | 'MANAGER';
  } = {},
): Promise<Paginated<ConversationRow>> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.channelId) params.set('channelId', query.channelId);
  if (query.channelType) params.set('channelType', query.channelType);
  if (query.search) params.set('search', query.search);
  // The API coerces any value to true, so only send the flag when it is on.
  if (query.unreadOnly) params.set('unreadOnly', 'true');
  if (query.assignedUserId) params.set('assignedUserId', query.assignedUserId);
  if (query.mode) params.set('mode', query.mode);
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
  query: { before?: string; limit?: number } = {},
): Promise<{ items: ChatMessage[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  params.set('limit', String(query.limit ?? 50));
  if (query.before) params.set('before', query.before);
  return api<{ items: ChatMessage[]; hasMore: boolean }>(
    `/conversations/${id}/messages?${params.toString()}`,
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
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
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

export async function handoffToManager(token: string, id: string, note?: string) {
  return api<ConversationRow>(`/conversations/${id}/handoff`, {
    method: 'POST',
    token,
    body: JSON.stringify(note ? { note } : {}),
  });
}

export async function returnConversationToAi(token: string, id: string) {
  return api<ConversationRow>(`/conversations/${id}/return-ai`, { method: 'POST', token });
}

export async function fetchTelegramLink(token: string) {
  return api<{ linked: boolean; botUsername: string }>('/me/telegram', { token });
}

export async function createTelegramLink(token: string) {
  return api<{ url: string; expiresInMinutes: number }>('/me/telegram/link', { method: 'POST', token });
}

export async function unlinkTelegram(token: string) {
  return api<{ ok: boolean }>('/me/telegram', { method: 'DELETE', token });
}

export type HandoffTimings = { reminderMinutes: number; escalationMinutes: number; overdueHours: number };

export async function fetchHandoffSettings(token: string) {
  return api<HandoffTimings>('/handoff/settings', { token });
}

export async function saveHandoffSettings(token: string, value: HandoffTimings) {
  return api<HandoffTimings>('/handoff/settings', { method: 'PUT', token, body: JSON.stringify(value) });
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
  provider: 'baileys' | 'gramjs' | 'meta' | 'whatsapp-cloud' | 'telegram-bot' | 'ig-bridge' | null;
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
  /** WhatsApp only: the office computer that holds the WhatsApp session (wa-bridge). */
  bridge?: WhatsAppBridgeInfo;
  /** Instagram only: the office computer that holds the Instagram session (ig-bridge). */
  igBridge?: InstagramBridgeInfo;
};

export type InstagramBridgeState =
  | 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'NEED_CODE' | 'NEED_APPROVAL'
  | 'BLOCKED' | 'SESSION_EXPIRED' | 'LOGGED_OUT' | 'LOGIN_FAILED';

export type InstagramBridgeInfo = {
  online: boolean;
  state: InstagramBridgeState;
  username?: string | null;
  codeMethod?: string | null;
  codeHint?: string | null;
  approvalNumber?: string | null;
  message?: string | null;
  retryAt?: number | null;
  updatedAt: string;
};

export type InstagramBridgeDetails = InstagramBridgeInfo & {
  hourlyLimit: number;
  sentLastHour: number;
  queued: number;
};

export type WhatsAppBridgeState = 'QR' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'LOGGED_OUT';

export type WhatsAppBridgeInfo = {
  online: boolean;
  state: WhatsAppBridgeState;
  phone: string | null;
  updatedAt: string;
};

export type WhatsAppEmbeddedSignupConfig = {
  appId: string;
  configId: string;
  featureType: 'whatsapp_business_app_onboarding';
  graphVersion: string;
  sdkVersion: string;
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
  return api<{
    channelId: string | null;
    oauthUrl?: string;
    mode?: 'whatsapp_coexistence_embedded_signup' | 'whatsapp_bridge_qr';
    config?: WhatsAppEmbeddedSignupConfig;
    bridgeOnline?: boolean;
  }>('/messaging/connect', {
    method: 'POST',
    token,
    body: JSON.stringify({ type }),
  });
}

export async function fetchWhatsAppEmbeddedSignupConfig(token: string) {
  return api<WhatsAppEmbeddedSignupConfig>('/messaging/whatsapp/embedded-signup-config', {
    token,
  });
}

export async function completeWhatsAppCoexistence(
  token: string,
  body: {
    code: string;
    wabaId?: string;
    phoneNumberId?: string;
    event?: string;
    /** Page the Facebook SDK login ran on: Meta may require it as redirect_uri for the code exchange. */
    redirectUri?: string;
    /** redirect_uri the Facebook SDK used in its login dialog (the code is bound to it). */
    dialogRedirectUri?: string;
  },
) {
  return api<{
    ok: boolean;
    mode: 'coexistence';
    channelId: string;
    wabaId: string;
    phoneNumberId: string;
    accountLabel: string | null;
    isOnBizApp: boolean | null;
    platformType: string | null;
    sync: {
      contacts: { ok: boolean; requestId: string | null; declinedOrAlreadySynced: boolean };
      history: { ok: boolean; requestId: string | null; declinedOrAlreadySynced: boolean };
    };
  }>('/messaging/whatsapp/coexistence/complete', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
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
  return api<{
    channelId: string | null;
    oauthUrl?: string;
    mode?: 'whatsapp_coexistence_embedded_signup' | 'whatsapp_bridge_qr';
    config?: WhatsAppEmbeddedSignupConfig;
    bridgeOnline?: boolean;
  }>('/messaging/reconnect', {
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
    online: boolean;
    state: WhatsAppBridgeState;
    qrDataUrl: string | null;
    phone: string | null;
    updatedAt: string;
  }>('/messaging/whatsapp/qr', { token });
}

function originFromApiUrl(apiUrl: string): string | null {
  const trimmed = apiUrl.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed.replace(/\/api\/v1$/i, '');
}

/** Realtime / uploads origin. Prefer configured API origin, with the Worker as the production default. */
export function getWsUrl() {
  const explicit = (process.env.NEXT_PUBLIC_WS_URL || '').replace(/\/+$/, '');
  if (explicit) return explicit;

  const fromApi = originFromApiUrl(process.env.NEXT_PUBLIC_API_URL || '');
  if (fromApi) return fromApi;

  return 'https://api.kadamedu.site';
}

export async function fetchSiteCatalog(): Promise<SiteCatalog> {
  return api<SiteCatalog>('/public/site?locale=ru');
}

export type AiSalesOverview = {
  period: { from: string | null; to: string | null };
  updatedAt: string;
  oqu: {
    available: boolean;
    reason?: string;
    totals?: {
      studentsTotal: number | null;
      studentsActive: number | null;
      groups: number | null;
      revenue: number | null;
      paymentsCount: number | null;
    };
    organizations?: Array<{
      code: string;
      name: string;
      studentsTotal: number | null;
      studentsActive: number | null;
      groups: number | null;
      revenue: number | null;
      paymentsCount: number | null;
      attendanceRate: number | null;
    }>;
  };
  kpis: {
    totalLeads: number;
    consultation: number;
    awaitingPayment: number;
    awaitingVoucher: number;
    won: number;
    lost: number;
    lostRefusal: number;
    lostNoResponse72h: number;
    handoffs: number;
    aiMessages: number;
    conversionPercent: number | null;
  };
};

export type KnowledgeEntry = {
  id: string;
  language: string;
  category: string;
  question: string;
  answer: string;
  isActive: boolean;
};

export async function fetchAiSalesOverview(token: string, from?: string, to?: string) {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const q = params.toString();
  return api<AiSalesOverview>(`/ai/sales-overview${q ? `?${q}` : ''}`, { token });
}

export async function postDirectorChat(token: string, question: string) {
  return api<{ answer: string; data?: AiSalesOverview }>('/ai/director-chat', {
    method: 'POST',
    token,
    body: JSON.stringify({ question }),
  });
}

export async function fetchKnowledge(token: string) {
  return api<KnowledgeEntry[]>('/ai/knowledge', { token });
}

export async function downloadOquExport(token: string) {
  const response = await rawFetch('/oqu/export.csv', { token });
  if (!response.ok) throw new Error(await parseError(response));
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'oqu-analytics.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export type OquContingentGroup = {
  id: string;
  organizationId: string;
  organizationCode: string;
  organizationName: string;
  name: string;
  teacherName: string | null;
  direction: string | null;
  capacity: number | null;
  enrolledCount: number | null;
  updatedAt: string;
};

export type OquContingentStudent = {
  id: string;
  organizationCode: string;
  organizationName: string;
  fullName: string;
  age: number | null;
  groupName: string;
  specialization: string;
  status: string;
  updatedAt: string;
};

export type OquContingentResponse = {
  groups: OquContingentGroup[];
  students: OquContingentStudent[];
  syncRuns: Array<{
    id: string;
    organizationCode: string;
    organizationName: string;
    fileName: string;
    status: string;
    rowsTotal: number;
    rowsImported: number;
    createdAt: string;
  }>;
};

export async function fetchOquContingent(
  token: string,
  organizationCode?: 'stepnoy-4' | 'karbysheva-15',
) {
  const qs = organizationCode ? `?organizationCode=${organizationCode}` : '';
  return api<OquContingentResponse>(`/oqu/contingent${qs}`, { token });
}

export async function importOquCsv(
  token: string,
  body: {
    organizationCode: 'stepnoy-4' | 'karbysheva-15';
    entity: 'students' | 'groups' | 'payments' | 'attendance';
    fileName?: string;
    csvText: string;
  },
) {
  return api<{
    id: string;
    status: string;
    rowsTotal: number;
    rowsImported: number;
  }>('/oqu/import', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

export async function createOquStudent(
  token: string,
  body: {
    organizationCode: 'stepnoy-4' | 'karbysheva-15';
    fullName: string;
    specialization: string;
    groupName: string;
    age?: number | null;
  },
) {
  return api<OquContingentStudent>('/oqu/students', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

export async function updateOquStudent(
  token: string,
  id: string,
  body: {
    fullName?: string;
    specialization?: string;
    groupName?: string;
    organizationCode?: 'stepnoy-4' | 'karbysheva-15';
    age?: number | null;
  },
) {
  return api<{
    id: string;
    fullName: string;
    age: number | null;
    groupName: string;
    specialization: string;
  }>(`/oqu/students/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify(body),
  });
}

export async function deleteOquStudent(token: string, id: string) {
  return api<{ ok: boolean; id: string }>(`/oqu/students/${id}`, {
    method: 'DELETE',
    token,
  });
}

export async function createOquGroup(
  token: string,
  body: {
    organizationCode: 'stepnoy-4' | 'karbysheva-15';
    name: string;
    direction: string;
    teacherName?: string;
    capacity?: number | null;
  },
) {
  return api<{ ok: boolean; name: string; direction: string }>('/oqu/groups', {
    method: 'POST',
    token,
    body: JSON.stringify(body),
  });
}

export async function updateOquGroup(
  token: string,
  id: string,
  body: {
    name?: string;
    direction?: string;
    teacherName?: string | null;
    organizationCode?: 'stepnoy-4' | 'karbysheva-15';
    capacity?: number | null;
  },
) {
  return api<{
    id: string;
    name: string;
    direction: string;
    teacherName: string;
    capacity: number | null;
  }>(`/oqu/groups/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify(body),
  });
}

export async function deleteOquGroup(token: string, id: string) {
  return api<{ ok: boolean; id: string }>(`/oqu/groups/${id}`, {
    method: 'DELETE',
    token,
  });
}

export type AutomationRule = {
  id: string;
  key: string;
  name: string;
  description: string;
  isEnabled: boolean;
};

export type AiStatusDto = {
  configured: boolean;
  enabled: boolean;
  ready: boolean;
  hasApiKey?: boolean;
  provider: string;
  model: string | null;
  baseUrl: string | null;
  defaultMode: string;
  reason: string;
  maxAutoMessages: number;
  dailyRequestCap?: number;
  dailyRequestUsed?: number;
};

export type AiSettingsDto = {
  enabled: boolean;
  provider: string;
  baseUrl: string;
  model: string;
  temperature: number;
  systemPromptRu: string;
  systemPromptKk: string;
  defaultMode: string;
  workingHoursStart: string;
  workingHoursEnd: string;
  handoffKeywords: string[];
  maxAutoMessages: number;
  dailyRequestCap?: number;
  hasApiKey?: boolean;
  /** «Инструкция по OQU для родителей». */
  oquParentInstructions?: string;
  probe?: { ok: boolean; detail: string } | null;
};

export async function fetchAutomationRules(token: string) {
  return api<AutomationRule[]>('/automation', { token });
}

export async function fetchAiStatus(token: string) {
  return api<AiStatusDto>('/ai/status', { token });
}

export async function fetchAiSettings(token: string) {
  return api<AiSettingsDto>('/ai/settings', { token });
}

export async function updateAiSettings(
  token: string,
  body: {
    enabled: boolean;
    provider: string;
    baseUrl: string;
    model: string;
    apiKey?: string;
    temperature: number;
    systemPromptRu: string;
    systemPromptKk: string;
    defaultMode: string;
    workingHoursStart: string;
    workingHoursEnd: string;
    handoffKeywords: string[];
    maxAutoMessages: number;
    dailyRequestCap?: number;
  },
) {
  return api<AiSettingsDto>('/ai/settings', {
    method: 'PATCH',
    token,
    body: JSON.stringify(body),
  });
}

export async function probeAi(token: string) {
  return api<{ ok: boolean; detail: string }>('/ai/probe', { method: 'POST', token });
}

export async function smokeAi(token: string) {
  return api<{
    readyForLiveMessenger: boolean;
    probe: { ok: boolean; detail: string };
    funnel: Record<string, unknown>;
    status: AiStatusDto;
  }>('/ai/smoke', { method: 'POST', token });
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


// --- «Рассылки» ---------------------------------------------------------------------------------

export type CampaignKind = 'BROADCAST' | 'PAYMENT' | 'OQU';
export type CampaignStatus = 'SCHEDULED' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
export type RecipientStatus =
  | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'REPLIED' | 'PAID_PENDING' | 'PAID' | 'CONFIRMED'
  | 'MANAGER' | 'NO_RESPONSE' | 'FAILED' | 'STALE' | 'DONE' | 'REMOVED' | 'OPTED_OUT';

export type RecipientDraft = {
  phone: string;
  parentName?: string | null;
  childName?: string | null;
  amount?: number | null;
  date?: string | null;
  clientId?: string | null;
  optOut?: boolean;
};

export type CampaignSummary = {
  id: string;
  kind: CampaignKind;
  name: string;
  status: CampaignStatus;
  schedule: 'NOW' | 'ONCE' | 'MONTHLY' | 'WEEKLY';
  scheduleDay: number | null;
  scheduleTime: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  amount: number | null;
  dueDate: string | null;
  month: string | null;
  createdAt: string;
  total: number;
  counts: Partial<Record<RecipientStatus, number>>;
};

export type CampaignRecipient = {
  id: string;
  phone: string;
  parentName: string | null;
  childName: string | null;
  vars: { amount?: number; date?: string } | null;
  status: RecipientStatus;
  attempts: number;
  lastSentAt: string | null;
  repliedAt: string | null;
  completedAt: string | null;
  completedByName: string | null;
  error: string | null;
  conversationId: string | null;
  channelType: 'WHATSAPP' | 'TELEGRAM' | null;
  aiEnabled: boolean | null;
  lastText: string | null;
};

export type CampaignDetail = CampaignSummary & {
  template: string;
  link: string | null;
  reminderIntervalHours: number;
  maxReminders: number;
  createdByName: string | null;
  recipients: CampaignRecipient[];
};

export type CampaignInput = {
  kind: CampaignKind;
  name: string;
  template?: string;
  amount?: number | null;
  dueDate?: string | null;
  month?: string | null;
  link?: string | null;
  schedule: 'NOW' | 'ONCE' | 'MONTHLY' | 'WEEKLY';
  scheduleDate?: string | null;
  scheduleTime?: string | null;
  scheduleDay?: number | null;
  reminderIntervalHours?: number | null;
  maxReminders?: number | null;
  recipients: RecipientDraft[];
  saveAsGroup?: string | null;
  sourceCampaignId?: string | null;
};

export type BroadcastSettings = {
  dailyLimit: number;
  windowStartHour: number;
  windowEndHour: number;
  minDelaySeconds: number;
  maxDelaySeconds: number;
  reminderIntervalHours: number;
  maxReminders: number;
  errorStopThreshold: number;
  consecutiveErrors: number;
  haltedAt: string | null;
  haltReason: string | null;
  sentToday?: number;
};

export type BroadcastGroup = { id: string; name: string; memberCount: number; updatedAt: string };
export type BroadcastGroupDetail = { id: string; name: string; members: RecipientDraft[] };
export type BroadcastClient = {
  id: string;
  parentName: string;
  phone: string;
  childName: string | null;
  direction: string | null;
  monthlyFee: number | null;
  language: string;
  broadcastOptOut: boolean;
};

export async function fetchBroadcastSettings(token: string) {
  return api<BroadcastSettings>('/broadcasts/settings', { token });
}

export async function saveBroadcastSettings(
  token: string,
  value: Pick<BroadcastSettings, 'dailyLimit' | 'windowStartHour' | 'windowEndHour' | 'minDelaySeconds' | 'maxDelaySeconds' | 'reminderIntervalHours' | 'maxReminders'>,
) {
  return api<BroadcastSettings>('/broadcasts/settings', { method: 'PUT', token, body: JSON.stringify(value) });
}

export async function resumeBroadcastSending(token: string) {
  return api<{ ok: boolean }>('/broadcasts/settings/resume', { method: 'POST', token });
}

export async function parseRecipients(token: string, text: string) {
  return api<{
    valid: Array<RecipientDraft & { phone: string }>;
    invalid: Array<{ line: string; reason: string }>;
    duplicates: number;
  }>('/broadcasts/parse', { method: 'POST', token, body: JSON.stringify({ text }) });
}

export async function fetchBroadcastClients(token: string, search = '') {
  const params = new URLSearchParams();
  if (search.trim()) params.set('search', search.trim());
  return api<{ items: BroadcastClient[] }>(`/broadcasts/clients?${params}`, { token });
}

export async function fetchBroadcastGroups(token: string) {
  return api<{ items: BroadcastGroup[] }>('/broadcasts/groups', { token });
}

export async function fetchBroadcastGroup(token: string, id: string) {
  return api<BroadcastGroupDetail>(`/broadcasts/groups/${id}`, { token });
}

export async function saveBroadcastGroup(
  token: string,
  value: { id?: string; name: string; members: RecipientDraft[] },
) {
  const body = JSON.stringify({ name: value.name, members: value.members });
  return value.id
    ? api<{ id: string }>(`/broadcasts/groups/${value.id}`, { method: 'PUT', token, body })
    : api<{ id: string }>('/broadcasts/groups', { method: 'POST', token, body });
}

export async function deleteBroadcastGroup(token: string, id: string) {
  return api<{ ok: boolean }>(`/broadcasts/groups/${id}`, { method: 'DELETE', token });
}

export async function previewBroadcast(
  token: string,
  value: {
    kind: CampaignKind;
    template?: string;
    amount?: number | null;
    dueDate?: string | null;
    month?: string | null;
    link?: string | null;
    language?: 'RU' | 'KK';
    recipient?: RecipientDraft;
  },
) {
  return api<{ text: string }>('/broadcasts/preview', { method: 'POST', token, body: JSON.stringify(value) });
}

export async function fetchCampaigns(token: string) {
  return api<{ items: CampaignSummary[] }>('/broadcasts/campaigns', { token });
}

export async function fetchCampaign(token: string, id: string) {
  return api<CampaignDetail>(`/broadcasts/campaigns/${id}`, { token });
}

export async function createCampaign(token: string, value: CampaignInput) {
  return api<{ id: string; recipients: number; invalid: number; nextRunAt: string | null; skipped?: number }>(
    '/broadcasts/campaigns',
    { method: 'POST', token, body: JSON.stringify(value) },
  );
}

export async function campaignAction(token: string, id: string, action: 'pause' | 'resume' | 'cancel') {
  return api<{ ok: boolean }>(`/broadcasts/campaigns/${id}/${action}`, { method: 'POST', token });
}

export async function deleteCampaign(token: string, id: string) {
  return api<{ ok: boolean }>(`/broadcasts/campaigns/${id}`, { method: 'DELETE', token });
}

export async function completeRecipient(token: string, campaignId: string, recipientId: string, type: 'PAID' | 'DONE') {
  return api<{ ok: boolean }>(`/broadcasts/campaigns/${campaignId}/recipients/${recipientId}/complete`, {
    method: 'POST',
    token,
    body: JSON.stringify({ type }),
  });
}

export async function removeRecipient(token: string, campaignId: string, recipientId: string) {
  return api<{ ok: boolean }>(`/broadcasts/campaigns/${campaignId}/recipients/${recipientId}`, {
    method: 'DELETE',
    token,
  });
}

export async function saveOquInstructions(token: string, text: string) {
  return api<{ ok: boolean; oquParentInstructions: string }>('/ai/settings/oqu-instructions', {
    method: 'PUT',
    token,
    body: JSON.stringify({ text }),
  });
}

// --- Instagram through the office computer (ig-bridge) -------------------------------------------

export async function fetchInstagramBridge(token: string) {
  return api<InstagramBridgeDetails>('/messaging/instagram/bridge', { token });
}

/** The password goes to the office computer once and is not stored. */
export async function instagramLogin(token: string, username: string, password: string) {
  return api<{ ok: true }>('/messaging/instagram/login', { token, method: 'POST', body: JSON.stringify({ username, password }) });
}

export async function instagramCode(token: string, code: string) {
  return api<{ ok: true }>('/messaging/instagram/code', { token, method: 'POST', body: JSON.stringify({ code }) });
}

export async function instagramApproved(token: string) {
  return api<{ ok: true }>('/messaging/instagram/approved', { token, method: 'POST', body: '{}' });
}

export async function instagramRetry(token: string) {
  return api<{ ok: true }>('/messaging/instagram/retry', { token, method: 'POST', body: '{}' });
}

export async function saveInstagramHourlyLimit(token: string, hourlyLimit: number) {
  return api<{ ok: true; hourlyLimit: number }>('/messaging/instagram/settings', {
    token,
    method: 'PUT',
    body: JSON.stringify({ hourlyLimit }),
  });
}
