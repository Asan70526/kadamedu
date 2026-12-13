import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import type { AppEnv } from '../../env';
import { withSql } from '../../db/client';
import { validationError, serviceUnavailable, notFound } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';

const MAX_TRANSPORT_BYTES = 50 * 1024 * 1024;
const MULTIPART_OVERHEAD_BYTES = 256 * 1024;
type UploadType = {
  mimeType: string;
  extensions: string[];
  signature: (bytes: Uint8Array) => boolean;
};

const UPLOAD_TYPES: UploadType[] = [
  { mimeType: 'image/jpeg', extensions: ['.jpg', '.jpeg'], signature: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mimeType: 'image/png', extensions: ['.png'], signature: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { mimeType: 'image/webp', extensions: ['.webp'], signature: (b) => text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WEBP' },
  { mimeType: 'image/gif', extensions: ['.gif'], signature: (b) => ['GIF87a', 'GIF89a'].includes(text(b, 0, 6)) },
  { mimeType: 'application/pdf', extensions: ['.pdf'], signature: (b) => text(b, 0, 5) === '%PDF-' },
  { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['.docx'], signature: (b) => zipSignature(b) },
  { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensions: ['.xlsx'], signature: (b) => zipSignature(b) },
  { mimeType: 'application/msword', extensions: ['.doc'], signature: (b) => oleSignature(b) },
  { mimeType: 'application/vnd.ms-excel', extensions: ['.xls'], signature: (b) => oleSignature(b) },
  { mimeType: 'audio/mpeg', extensions: ['.mp3'], signature: (b) => text(b, 0, 3) === 'ID3' || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0) },
  { mimeType: 'audio/ogg', extensions: ['.ogg', '.oga'], signature: (b) => text(b, 0, 4) === 'OggS' },
  { mimeType: 'audio/mp4', extensions: ['.m4a'], signature: (b) => text(b, 4, 4) === 'ftyp' },
  { mimeType: 'audio/wav', extensions: ['.wav'], signature: (b) => text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WAVE' },
  { mimeType: 'audio/webm', extensions: ['.webm'], signature: ebmlSignature },
  { mimeType: 'video/mp4', extensions: ['.mp4'], signature: (b) => text(b, 4, 4) === 'ftyp' },
  { mimeType: 'video/webm', extensions: ['.webm'], signature: ebmlSignature },
];

function text(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

function zipSignature(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function oleSignature(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
}

function ebmlSignature(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
}

function safeOriginalName(value: string): string {
  const basename = value.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = basename.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').trim();
  return (cleaned || 'file').slice(0, 180);
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
}

function isUploadFile(value: unknown): value is File {
  if (!value || typeof value !== 'object') return false;
  return (
    'name' in value &&
    typeof value.name === 'string' &&
    'size' in value &&
    typeof value.size === 'number' &&
    'type' in value &&
    typeof value.type === 'string' &&
    'arrayBuffer' in value &&
    typeof value.arrayBuffer === 'function'
  );
}

function configuredMaxBytes(env: Env): number {
  const rawValue = env.MAX_UPLOAD_MB?.trim();
  const value = rawValue ? Number(rawValue) : 15;
  const megabytes = Number.isFinite(value) ? Math.min(Math.max(value, 1), 50) : 15;
  return Math.min(MAX_TRANSPORT_BYTES, Math.floor(megabytes * 1024 * 1024));
}

async function readBoundedBody(request: Request, maxBytes: number): Promise<Blob> {
  const maxBodyBytes = maxBytes + MULTIPART_OVERHEAD_BYTES;
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
    throw validationError(`Файл слишком большой. Максимальный размер — ${Math.floor(maxBytes / 1024 / 1024)} МБ.`);
  }
  if (request.headers.has('content-encoding')) {
    throw validationError('Сжатые загрузки не поддерживаются');
  }
  if (!request.body) throw validationError('Файл не выбран');

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBodyBytes) {
        await reader.cancel();
        throw validationError(`Файл слишком большой. Максимальный размер — ${Math.floor(maxBytes / 1024 / 1024)} МБ.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Blob([body]);
}

function contentDisposition(name: string, inline: boolean): string {
  const fallback = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function createUploadRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.post('/uploads', auth, requirePermission('uploads:write'), async (c) => {
    const bucket = c.env.UPLOADS_BUCKET;
    if (!bucket) throw serviceUnavailable('Хранилище загрузок не настроено');

    const maxBytes = configuredMaxBytes(c.env);
    const requestBody = await readBoundedBody(c.req.raw, maxBytes);
    let form: FormData;
    try {
      form = await new Request(c.req.url, {
        method: 'POST',
        headers: c.req.raw.headers,
        body: requestBody,
      }).formData();
    } catch {
      throw validationError('Некорректный multipart-запрос');
    }

    const entries = [...form.entries()] as Array<[string, unknown]>;
    const files = entries.filter(([, value]) => isUploadFile(value));
    const fileEntry = form.get('file');
    if (
      files.length !== 1 ||
      files[0]?.[0] !== 'file' ||
      !isUploadFile(fileEntry) ||
      fileEntry.size === 0
    ) {
      throw validationError('Файл не выбран');
    }
    if (fileEntry.size > maxBytes) {
      throw validationError(`Файл слишком большой. Максимальный размер — ${Math.floor(maxBytes / 1024 / 1024)} МБ.`);
    }

    const name = safeOriginalName(fileEntry.name);
    const extension = extensionOf(name);
    const mimeType = fileEntry.type.toLowerCase().split(';')[0]?.trim() ?? '';
    const allowed = UPLOAD_TYPES.find(
      (item) => item.mimeType === mimeType && item.extensions.includes(extension),
    );
    if (!allowed) {
      throw validationError(
        'Неподдерживаемый тип файла. Разрешены изображения (JPG, PNG, WEBP, GIF), документы (PDF, DOC, DOCX, XLS, XLSX), аудио (MP3, OGG, M4A, WAV) и видео MP4.',
      );
    }

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    if (!allowed.signature(bytes)) {
      throw validationError('Содержимое файла не соответствует его расширению');
    }

    const now = new Date();
    const id = crypto.randomUUID().toLowerCase();
    const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}${extension}`;
    await bucket.put(key, bytes, {
      httpMetadata: { contentType: allowed.mimeType },
      customMetadata: {
        originalName: name,
        mimeType: allowed.mimeType,
        uploadedBy: c.get('authUser').id,
        createdAt: now.toISOString(),
      },
    });

    const path = `/uploads/${key}`;
    const configuredOrigin = c.env.API_V2_PUBLIC_URL?.trim().replace(/\/+$/, '');
    const origin = configuredOrigin || new URL(c.req.url).origin;
    const result = {
      id,
      url: `${origin}${path}`,
      path,
      name,
      mimeType: allowed.mimeType,
      size: bytes.byteLength,
      createdAt: now.toISOString(),
    };

    const waitUntil = getWaitUntil(c);
    const auditAttempt = withSql(c.env, waitUntil, async (sql) => {
      await sql`
        INSERT INTO activities (
          id, type, entity, "entityId", "actorId", message, meta, ip, "userAgent", "createdAt"
        ) VALUES (
          ${`c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`},
          'UPLOAD_CREATED', 'Upload', ${id}, ${c.get('authUser').id},
          ${`Загружен файл ${name}`},
          ${JSON.stringify({ mimeType: allowed.mimeType, size: bytes.byteLength, path })}::jsonb,
          ${c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? null},
          ${c.req.header('user-agent')?.slice(0, 500) ?? null},
          ${now}
        )
      `;
    }).catch(() => undefined);
    if (waitUntil) waitUntil(auditAttempt);
    else await auditAttempt;

    return c.json(result, 201);
  });

  return routes;
}

export function createUploadDeliveryRoutes() {
  const routes = new Hono<AppEnv>();
  routes.get('/uploads/*', async (c) => {
    const bucket = c.env.UPLOADS_BUCKET;
    if (!bucket) throw serviceUnavailable('Хранилище загрузок не настроено');
    const pathname = new URL(c.req.url).pathname;
    const key = pathname.startsWith('/uploads/') ? pathname.slice('/uploads/'.length) : '';
    const match = /^(\d{4})\/(0[1-9]|1[0-2])\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.[a-z0-9]{1,8})$/.exec(key);
    if (!match) throw notFound('Файл не найден');

    const object = await bucket.get(key);
    if (!object) throw notFound('Файл не найден');
    const extension = match[4]?.toLowerCase() ?? '';
    const storedMimeType = object.customMetadata?.mimeType;
    const allowed = UPLOAD_TYPES.find(
      (item) => item.extensions.includes(extension) && item.mimeType === storedMimeType,
    );
    if (!allowed) throw notFound('Файл не найден');
    const name = safeOriginalName(object.customMetadata?.originalName ?? `file${extension}`);
    const inline = allowed.mimeType.startsWith('image/') ||
      allowed.mimeType.startsWith('audio/') ||
      allowed.mimeType.startsWith('video/');
    const headers = new Headers({
      'Content-Type': allowed.mimeType,
      'Content-Length': String(object.size),
      'Content-Disposition': contentDisposition(name, inline),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'public, max-age=2592000, immutable',
      ETag: object.httpEtag,
    });

    return new Response(object.body, { headers });
  });

  return routes;
}
