/**
 * KADAMEDU wa-bridge: holds the WhatsApp session (Baileys, linked device by QR) on the office PC
 * and relays messages to the CRM API. Only the `session/` folder is kept on disk.
 *
 *   inbound  WhatsApp → POST /wa-bridge/messages      (buffered on disk until the API accepts it)
 *   status   QR / connected / logged out → POST /wa-bridge/status
 *   outbound WebSocket /wa-bridge/socket wakes us → GET /wa-bridge/outbox → send → POST result
 *            (plus polling every 3 s while the socket is down, every 60 s while it is up)
 *   receipts delivered / read → POST /wa-bridge/receipts
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  getContentType,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isLidUser,
  isPnUser,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  useMultiFileAuthState,
} from 'baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  // .env is optional when variables come from the environment.
}

const API_URL = (process.env.API_URL || 'https://api.kadamedu.site/api/v1').replace(/\/+$/, '');
const API_ORIGIN = new URL(API_URL).origin;
const SECRET = (process.env.WA_BRIDGE_SECRET || '').trim();
const SESSION_DIR = path.resolve(ROOT, process.env.SESSION_DIR || 'session');
const AUTH_DIR = path.join(SESSION_DIR, 'auth');
const PENDING_FILE = path.join(SESSION_DIR, 'pending-inbound.json');
/** How long a QR keeps being refreshed after «Подключить» before we stop and wait again. */
const QR_WINDOW_MS = 5 * 60 * 1000;
/** Messages that the phone hands us on (re)connect older than this are ignored. */
const MAX_BACKLOG_MS = 7 * 24 * 60 * 60 * 1000;

if (!SECRET) {
  console.error('[wa-bridge] WA_BRIDGE_SECRET is not set (apps/wa-bridge/.env). Exiting.');
  process.exit(1);
}

const logger = pino({ level: process.env.BAILEYS_LOG_LEVEL || 'warn' });
const log = (...args) => console.log(new Date().toISOString(), '[wa-bridge]', ...args);
const warn = (...args) => console.warn(new Date().toISOString(), '[wa-bridge]', ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------

async function api(method, route, body) {
  const response = await fetch(`${API_URL}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${SECRET}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`${method} ${route} → HTTP ${response.status} ${text.slice(0, 200)}`);
  }
  return response.json().catch(() => ({}));
}

// ---------------------------------------------------------------------------------------------
// WhatsApp state
// ---------------------------------------------------------------------------------------------

let sock = null;
let starting = false;
let connected = false;
let me = { jid: null, phone: null, name: null };
let qrUntil = 0;
let reconnectDelay = 2_000;
let reconnectTimer = null;
let lastStatus = { state: 'DISCONNECTED' };

async function reportStatus(state, extra = {}) {
  lastStatus = { state, ...extra };
  try {
    await api('POST', '/wa-bridge/status', {
      state,
      qrDataUrl: extra.qrDataUrl ?? null,
      jid: me.jid,
      phone: me.phone,
      name: me.name,
    });
  } catch (error) {
    warn('status report failed:', error.message);
  }
}

/** True once a phone has been linked (creds.json exists even before the QR is scanned). */
function hasSession() {
  const file = path.join(AUTH_DIR, 'creds.json');
  if (!existsSync(file)) return false;
  try {
    return Boolean(JSON.parse(readFileSync(file, 'utf8'))?.me?.id);
  } catch {
    return false;
  }
}

async function wipeSession() {
  await rm(AUTH_DIR, { recursive: true, force: true });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(reconnectDelay * 2, 60_000);
  log(`reconnecting in ${Math.round(delay / 1000)} s`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void startSocket();
  }, delay);
}

async function stopSocket() {
  const current = sock;
  sock = null;
  connected = false;
  if (!current) return;
  try {
    current.ev.removeAllListeners();
    current.end(undefined);
  } catch {
    // already closed
  }
}

async function startSocket() {
  if (starting || sock) return;
  starting = true;
  try {
    await mkdir(AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
    const socket = makeWASocket({
      ...(version ? { version } : {}),
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
      logger,
      // Stock browser name: WhatsApp rejects custom names when linking.
      browser: Browsers.windows('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      // Our own sends are recorded through the API, not echoed back as new messages.
      emitOwnEvents: false,
      connectTimeoutMs: 60_000,
      defaultQueryTimeoutMs: 60_000,
      keepAliveIntervalMs: 20_000,
      getMessage: async () => undefined,
      shouldSyncHistoryMessage: () => false,
    });
    sock = socket;

    socket.ev.on('creds.update', saveCreds);

    socket.ev.on('connection.update', async (update) => {
      if (socket !== sock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (Date.now() > qrUntil) {
          // Nobody asked to link right now (e.g. after a logout): stop instead of cycling QR codes.
          log('QR requested but nobody pressed Connect in the CRM recently - waiting');
          await stopSocket();
          await reportStatus('DISCONNECTED');
          return;
        }
        const qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320, errorCorrectionLevel: 'M' });
        log('new QR code - scan it in CRM Integrations > WhatsApp');
        await reportStatus('QR', { qrDataUrl });
      }

      if (connection === 'open') {
        connected = true;
        reconnectDelay = 2_000;
        qrUntil = 0;
        const jid = socket.user?.id ? jidNormalizedUser(socket.user.id) : null;
        me = {
          jid,
          phone: jid ? jid.split('@')[0].replace(/\D/g, '') : null,
          name: socket.user?.name || socket.user?.verifiedName || null,
        };
        log(`connected as +${me.phone}`);
        await reportStatus('CONNECTED');
        void flushInbound();
        void drainOutbox();
      }

      if (connection === 'close') {
        connected = false;
        const code = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.message || 'unknown';
        warn(`connection closed: code=${code ?? '?'} ${reason}`);
        await stopSocket();

        if (code === DisconnectReason.loggedOut || code === 403) {
          // Unlinked on the phone (or banned): a new QR is required.
          await wipeSession();
          me = { jid: null, phone: null, name: null };
          await reportStatus('LOGGED_OUT');
          return;
        }
        if (code === DisconnectReason.restartRequired) {
          // Normal right after scanning the QR.
          void startSocket();
          return;
        }
        if (!hasSession() && Date.now() > qrUntil) {
          await reportStatus('DISCONNECTED');
          return;
        }
        if (code === DisconnectReason.connectionReplaced) {
          // Another copy of the bridge took the session; back off for a while.
          reconnectDelay = 60_000;
        }
        // While linking, a fresh QR should come right away.
        if (!hasSession()) reconnectDelay = 1_500;
        await reportStatus('CONNECTING');
        scheduleReconnect();
      }
    });

    socket.ev.on('messages.upsert', ({ messages, type }) => {
      for (const message of messages) {
        void handleIncoming(message, type).catch((error) => warn('inbound failed:', error.message));
      }
    });

    socket.ev.on('messages.update', (updates) => {
      const receipts = [];
      for (const { key, update } of updates) {
        if (!key?.fromMe || !key.id || update?.status == null) continue;
        const status = update.status === 0 ? 'FAILED'
          : update.status === 3 ? 'DELIVERED'
            : update.status >= 4 ? 'READ' : null;
        if (status) receipts.push({ id: key.id, status });
      }
      if (receipts.length) {
        api('POST', '/wa-bridge/receipts', { updates: receipts }).catch((error) => warn('receipts failed:', error.message));
      }
    });
  } catch (error) {
    warn('start failed:', error.message);
    sock = null;
    scheduleReconnect();
  } finally {
    starting = false;
  }
}

// ---------------------------------------------------------------------------------------------
// Inbound
// ---------------------------------------------------------------------------------------------

let pending = [];
const seen = new Set();
let flushing = false;

async function loadPending() {
  try {
    pending = JSON.parse(await readFile(PENDING_FILE, 'utf8'));
    if (!Array.isArray(pending)) pending = [];
  } catch {
    pending = [];
  }
  for (const item of pending) seen.add(item.id);
}

async function savePending() {
  await mkdir(SESSION_DIR, { recursive: true });
  await writeFile(PENDING_FILE, JSON.stringify(pending));
}

async function resolveChat(key) {
  const remote = jidNormalizedUser(key.remoteJid);
  let phoneJid = isPnUser(remote) ? remote : null;
  if (!phoneJid && key.remoteJidAlt && isPnUser(key.remoteJidAlt)) phoneJid = jidNormalizedUser(key.remoteJidAlt);
  if (!phoneJid && isLidUser(remote)) {
    try {
      const mapped = await sock?.signalRepository?.lidMapping?.getPNForLID?.(remote);
      if (mapped) phoneJid = jidNormalizedUser(mapped);
    } catch {
      // mapping is optional
    }
  }
  const chatJid = phoneJid || remote;
  const phone = phoneJid ? phoneJid.split('@')[0].replace(/\D/g, '') : null;
  return { chatJid, phone };
}

function describe(message) {
  const content = normalizeMessageContent(message.message);
  if (!content) return null;
  const kind = getContentType(content);
  switch (kind) {
    case 'conversation':
      return { type: 'TEXT', text: content.conversation || '' };
    case 'extendedTextMessage':
      return { type: 'TEXT', text: content.extendedTextMessage?.text || '' };
    case 'imageMessage':
      return { type: 'IMAGE', text: content.imageMessage?.caption || '', mimeType: content.imageMessage?.mimetype };
    case 'videoMessage':
      return { type: 'VIDEO', text: content.videoMessage?.caption || '', mimeType: content.videoMessage?.mimetype };
    case 'audioMessage':
      return { type: 'AUDIO', text: '', mimeType: content.audioMessage?.mimetype };
    case 'documentMessage':
      return {
        type: 'DOCUMENT',
        text: content.documentMessage?.caption || '',
        fileName: content.documentMessage?.fileName,
        mimeType: content.documentMessage?.mimetype,
      };
    case 'stickerMessage':
      return { type: 'IMAGE', text: '🖼 Стикер', mimeType: content.stickerMessage?.mimetype };
    case 'contactMessage':
      return { type: 'TEXT', text: `👤 Контакт: ${content.contactMessage?.displayName || ''}`.trim() };
    case 'locationMessage':
      return {
        type: 'TEXT',
        text: `📍 Геолокация: https://maps.google.com/?q=${content.locationMessage?.degreesLatitude},${content.locationMessage?.degreesLongitude}`,
      };
    default:
      // reactions, edits, protocol / system messages, polls … are not chat messages for the CRM
      return null;
  }
}

async function handleIncoming(message, upsertType) {
  const key = message.key;
  if (!key?.id || !key.remoteJid || !message.message) return;
  if (isJidGroup(key.remoteJid) || isJidBroadcast(key.remoteJid) || isJidNewsletter(key.remoteJid)) return;
  if (key.remoteJid === 'status@broadcast') return;
  if (seen.has(key.id)) return;

  const body = describe(message);
  if (!body) return;
  const timestamp = Number(message.messageTimestamp?.toNumber?.() ?? message.messageTimestamp) || Math.floor(Date.now() / 1000);
  if (Date.now() - timestamp * 1000 > MAX_BACKLOG_MS) return;

  const { chatJid, phone } = await resolveChat(key);
  if (me.jid && chatJid === me.jid) return; // «Избранное» / notes to self

  seen.add(key.id);
  pending.push({
    id: key.id,
    chatJid,
    phone,
    name: key.fromMe ? null : (message.pushName || null),
    fromMe: Boolean(key.fromMe),
    text: (body.text || '').slice(0, 20000),
    type: body.type,
    fileName: body.fileName || null,
    mimeType: body.mimeType || null,
    timestamp,
  });
  if (upsertType !== 'notify') log(`stored ${upsertType} message ${key.id}`);
  await savePending();
  void flushInbound();
}

async function flushInbound() {
  if (flushing || !me.jid) return;
  flushing = true;
  try {
    while (pending.length) {
      // Queue messages are capped at 128 KB: send small batches.
      const batch = [];
      let size = 0;
      for (const item of pending) {
        const itemSize = JSON.stringify(item).length;
        if (batch.length && (batch.length >= 50 || size + itemSize > 90_000)) break;
        batch.push(item);
        size += itemSize;
      }
      await api('POST', '/wa-bridge/messages', { channelJid: me.jid, messages: batch });
      const sent = new Set(batch.map((item) => item.id));
      pending = pending.filter((item) => !sent.has(item.id));
      await savePending();
    }
  } catch (error) {
    warn('inbound upload failed, will retry:', error.message);
    setTimeout(() => void flushInbound(), 5_000);
  } finally {
    flushing = false;
  }
}

// ---------------------------------------------------------------------------------------------
// Outbound
// ---------------------------------------------------------------------------------------------

let draining = false;
let drainAgain = false;

function mediaKind(mime = '') {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

/**
 * Campaign messages («Рассылки», item.paced): the API hands them out one by one with a random
 * 20-60 s pause. Before sending we check the number is on WhatsApp and show «typing…» briefly,
 * like a person would.
 */
async function preparePaced(jid) {
  if (jid.endsWith('@s.whatsapp.net')) {
    // An empty list = the number is not on WhatsApp; undefined / error = unknown, send anyway.
    const list = await sock.onWhatsApp(jid).catch(() => undefined);
    if (Array.isArray(list) && !list.some((entry) => entry.exists)) {
      throw Object.assign(new Error('not_on_whatsapp'), { permanent: true });
    }
  }
  await sock.presenceSubscribe(jid).catch(() => undefined);
  await sock.sendPresenceUpdate('composing', jid).catch(() => undefined);
  await sleep(2_000 + Math.floor(Math.random() * 3_000));
  await sock.sendPresenceUpdate('paused', jid).catch(() => undefined);
}

let pacedTimer = null;
function schedulePacedPoll(seconds) {
  if (pacedTimer) clearTimeout(pacedTimer);
  pacedTimer = setTimeout(() => {
    pacedTimer = null;
    void drainOutbox();
  }, Math.max(1, Math.min(Number(seconds) || 30, 900)) * 1000);
}

async function sendOne(item) {
  const jid = item.externalChatId;
  if (item.paced) await preparePaced(jid);
  const attachments = Array.isArray(item.attachments) ? item.attachments : [];
  const attachment = attachments.find((entry) => entry && typeof entry.url === 'string');
  const text = (item.text || '').trim();
  if (attachment) {
    const url = new URL(attachment.url, API_ORIGIN).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw Object.assign(new Error(`attachment HTTP ${response.status}`), { permanent: true });
    const buffer = Buffer.from(await response.arrayBuffer());
    const mime = attachment.mimeType || response.headers.get('content-type') || 'application/octet-stream';
    const kind = mediaKind(mime);
    const content = kind === 'document'
      ? { document: buffer, mimetype: mime, fileName: attachment.fileName || 'file', caption: text || undefined }
      : kind === 'audio'
        ? { audio: buffer, mimetype: mime }
        : { [kind]: buffer, mimetype: mime, caption: text || undefined };
    return sock.sendMessage(jid, content);
  }
  if (!text) throw Object.assign(new Error('empty message'), { permanent: true });
  return sock.sendMessage(jid, { text });
}

async function drainOutbox() {
  if (!connected || !sock) return;
  if (draining) {
    drainAgain = true;
    return;
  }
  draining = true;
  try {
    do {
      drainAgain = false;
      const { messages = [], nextPollSeconds = null } = await api('GET', '/wa-bridge/outbox');
      if (nextPollSeconds) schedulePacedPoll(nextPollSeconds);
      for (const item of messages) {
        if (!connected || !sock) return;
        try {
          const sent = await sendOne(item);
          await api('POST', `/wa-bridge/outbox/${encodeURIComponent(item.id)}`, {
            ok: true,
            externalId: sent?.key?.id ?? null,
          });
          log(`sent ${item.id}`);
        } catch (error) {
          warn(`send ${item.id} failed:`, error.message);
          await api('POST', `/wa-bridge/outbox/${encodeURIComponent(item.id)}`, {
            ok: false,
            retry: !error.permanent,
            error: String(error.message || 'send failed').slice(0, 300),
          }).catch(() => undefined);
        }
      }
      if (messages.length === 20) drainAgain = true;
    } while (drainAgain);
  } catch (error) {
    warn('outbox failed:', error.message);
  } finally {
    draining = false;
  }
}

// ---------------------------------------------------------------------------------------------
// Commands from the CRM (over the API WebSocket)
// ---------------------------------------------------------------------------------------------

async function runCommand(action) {
  log(`command: ${action}`);
  if (action === 'start') {
    if (connected) {
      await reportStatus('CONNECTED');
      return;
    }
    qrUntil = Date.now() + QR_WINDOW_MS;
    if (lastStatus.state === 'QR' && lastStatus.qrDataUrl) await reportStatus('QR', { qrDataUrl: lastStatus.qrDataUrl });
    if (!sock && !starting) await startSocket();
    return;
  }
  if (action === 'relogin' || action === 'logout') {
    if (sock && connected) {
      try {
        await sock.logout();
      } catch {
        // continue with a local wipe
      }
    }
    await stopSocket();
    await wipeSession();
    me = { jid: null, phone: null, name: null };
    await reportStatus('LOGGED_OUT');
    if (action === 'relogin') {
      qrUntil = Date.now() + QR_WINDOW_MS;
      await startSocket();
    }
  }
}

let ws = null;
let wsOpen = false;
let wsDelay = 2_000;

function connectApiSocket() {
  const url = `${API_URL.replace(/^http/, 'ws')}/wa-bridge/socket`;
  const socket = new WebSocket(url, { headers: { authorization: `Bearer ${SECRET}` } });
  ws = socket;
  let ping = null;

  socket.on('open', () => {
    wsOpen = true;
    wsDelay = 2_000;
    log('linked to the CRM API');
    ping = setInterval(() => {
      try {
        socket.send(JSON.stringify({ event: 'ping' }));
      } catch {
        // close handler reconnects
      }
    }, 25_000);
    // Tell the CRM where we are (also after the API restarted).
    void reportStatus(lastStatus.state, lastStatus.state === 'QR' ? { qrDataUrl: lastStatus.qrDataUrl } : {});
    void drainOutbox();
  });

  socket.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (message.event === 'wa.outbox') void drainOutbox();
    if (message.event === 'wa.command' && message.data?.action) {
      void runCommand(message.data.action).catch((error) => warn('command failed:', error.message));
    }
  });

  const reconnect = () => {
    if (ping) clearInterval(ping);
    ping = null;
    if (ws !== socket) return;
    wsOpen = false;
    ws = null;
    const delay = wsDelay;
    wsDelay = Math.min(wsDelay * 2, 30_000);
    setTimeout(connectApiSocket, delay);
  };
  socket.on('close', (code) => {
    warn(`API socket closed (${code})`);
    reconnect();
  });
  socket.on('error', (error) => {
    warn('API socket error:', error.message);
    try {
      socket.terminate();
    } catch {
      // ignore
    }
    reconnect();
  });
  socket.on('unexpected-response', (_request, response) => {
    warn(`API socket refused: HTTP ${response.statusCode}`);
  });
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

async function main() {
  log(`starting; API ${API_URL}; session ${SESSION_DIR}`);
  await mkdir(SESSION_DIR, { recursive: true });
  await loadPending();
  connectApiSocket();

  if (hasSession()) {
    await startSocket();
  } else {
    log('no WhatsApp session yet - press Connect in CRM Integrations to get a QR code');
    await reportStatus('DISCONNECTED');
  }

  // Fallback polling: fast while the push socket is down, slow while it is up.
  let lastPoll = 0;
  setInterval(() => {
    const interval = wsOpen ? 60_000 : 3_000;
    if (Date.now() - lastPoll < interval) return;
    lastPoll = Date.now();
    void drainOutbox();
    if (pending.length) void flushInbound();
  }, 1_000);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    log(`${signal}: shutting down`);
    await stopSocket();
    process.exit(0);
  });
}
process.on('unhandledRejection', (error) => warn('unhandled:', error?.message || error));

void main();
