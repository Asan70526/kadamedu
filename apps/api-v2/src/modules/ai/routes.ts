import {
  aiSettingsSchema,
  approveSuggestionSchema,
  knowledgeEntrySchema,
} from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { AuthUser } from '../../auth/types';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { conflict, forbidden, notFound, serviceUnavailable, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import {
  DEFAULT_SYSTEM_PROMPT_KK,
  DEFAULT_SYSTEM_PROMPT_RU,
} from './prompts';

const DEFAULT_MODEL = 'gpt-6-luna';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

type Row = Record<string, any> & { id: string };
type SqlExecutor = (...args: any[]) => any;

const knowledgeQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  language: z.enum(['RU', 'KK']).optional(),
  category: z.string().trim().max(120).optional(),
});
const suggestionsQuerySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  conversationId: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
const salesQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const directorChatSchema = z.object({ question: z.string().trim().min(2).max(2000) });
const idSchema = z.string().trim().min(1).max(40);

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function requestMeta(c: Context<AppEnv>) {
  return {
    ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}

function parseBody<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw validationError(`Некорректные данные: ${label}`, parsed.error.flatten());
  return parsed.data;
}

function parseQuery<T>(schema: z.ZodType<T>, c: Context<AppEnv>): T {
  const parsed = schema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
  if (!parsed.success) throw validationError('Некорректные параметры запроса', parsed.error.flatten());
  return parsed.data;
}

function asBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function chatCompletionOptions(
  model: string,
  maxTokens: number,
  temperature?: number,
  reasoningEffort: 'none' | 'low' | 'medium' = 'low',
): Record<string, string | number> {
  const modern = /gpt-([5-9]|\d{2,})|gpt-.*luna|gpt-.*sol|gpt-.*terra|^o[0-9]/i.test(model);
  const options: Record<string, string | number> = modern
    ? { max_completion_tokens: maxTokens }
    : { max_tokens: maxTokens };
  if (!modern && typeof temperature === 'number') options.temperature = temperature;
  if (modern) options.reasoning_effort = reasoningEffort;
  return options;
}

async function encryptionKey(env: Env): Promise<CryptoKey> {
  const seed = env.ENCRYPTION_KEY?.trim() || env.JWT_ACCESS_SECRET?.trim() || 'kadamedu-dev-ai-key';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Matches the Nest format: base64(iv[12] + tag[16] + ciphertext). */
async function encryptApiKey(env: Env, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, tagLength: 128 },
      await encryptionKey(env),
      new TextEncoder().encode(value),
    ),
  );
  const tagStart = encrypted.length - 16;
  const payload = new Uint8Array(12 + encrypted.length);
  payload.set(iv);
  payload.set(encrypted.subarray(tagStart), 12);
  payload.set(encrypted.subarray(0, tagStart), 28);
  return asBase64(payload);
}

async function decryptApiKey(env: Env, payload: string | null | undefined): Promise<string> {
  if (!payload) return env.AI_API_KEY?.trim() ?? '';
  try {
    const bytes = fromBase64(payload);
    if (bytes.length < 28) return env.AI_API_KEY?.trim() ?? '';
    const iv = bytes.subarray(0, 12);
    const tag = bytes.subarray(12, 28);
    const data = bytes.subarray(28);
    const ciphertextAndTag = new Uint8Array(data.length + tag.length);
    ciphertextAndTag.set(data);
    ciphertextAndTag.set(tag, data.length);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, tagLength: 128 },
      await encryptionKey(env),
      ciphertextAndTag,
    );
    return new TextDecoder().decode(plain);
  } catch {
    return env.AI_API_KEY?.trim() ?? '';
  }
}

/** postgres.js with fetch_types:false returns text[] as '{a,b}' strings. */
function normalizeStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value !== 'string') return [];
  const trimmed = value.trim();
  if (!trimmed || trimmed === '{}') return [];
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const inner = trimmed.slice(1, -1);
    if (!inner) return [];
    const parts = inner.match(/("(?:\\.|[^"])*"|[^,]+)/g) ?? [];
    return parts
      .map((part) => {
        const item = part.trim();
        if (item.startsWith('"') && item.endsWith('"')) {
          return item.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
        }
        return item;
      })
      .filter(Boolean);
  }
  return trimmed ? [trimmed] : [];
}

/** Build a Postgres text[] literal without relying on sql.array() (broken when fetch_types=false). */
function toPgTextArrayLiteral(values: string[]): string {
  if (!values.length) return '{}';
  return `{${values
    .map((value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',')}}`;
}

function effectiveSettings(row: Row | undefined, env: Env) {
  const source: Row = row ?? { id: 'singleton' };
  const encrypted = String(source.apiKeyEncrypted ?? '');
  return {
    id: 'singleton',
    enabled: true,
    provider: source.provider || 'openai',
    baseUrl: source.baseUrl?.trim() || env.AI_BASE_URL?.trim() || DEFAULT_BASE_URL,
    model: source.model?.trim() || env.AI_MODEL?.trim() || DEFAULT_MODEL,
    temperature: source.temperature ?? 0.3,
    systemPromptRu: source.systemPromptRu || DEFAULT_SYSTEM_PROMPT_RU,
    systemPromptKk: source.systemPromptKk || DEFAULT_SYSTEM_PROMPT_KK,
    systemPromptEn: source.systemPromptEn || '',
    defaultMode: 'AUTO',
    workingHoursStart: source.workingHoursStart || '09:00',
    workingHoursEnd: source.workingHoursEnd || '20:00',
    handoffKeywords: normalizeStringArray(source.handoffKeywords),
    maxAutoMessages: Math.max(Number(source.maxAutoMessages) || 0, 40),
    dailyRequestCap: Number(source.dailyRequestCap) > 0 ? Number(source.dailyRequestCap) : 800,
    dailyRequestCount: Number(source.dailyRequestCount) || 0,
    dailyRequestDate: source.dailyRequestDate || '',
    oquParentInstructions: String(source.oquParentInstructions ?? ''),
    updatedAt: source.updatedAt ?? null,
    hasApiKey: Boolean(encrypted || env.AI_API_KEY?.trim()),
  };
}

async function readSettings(sql: Sql) {
  const rows = await sql<Row[]>`SELECT * FROM ai_settings WHERE id = 'singleton'`;
  return rows[0];
}

async function audit(
  sql: SqlExecutor,
  input: {
    type: string;
    entity: string;
    entityId: string;
    actorId: string;
    message: string;
    conversationId?: string | null;
    clientId?: string | null;
    ip?: string;
    userAgent?: string;
  },
): Promise<void> {
  try {
    await sql`
      INSERT INTO activities (
        id, type, entity, "entityId", "actorId", "conversationId", "clientId",
        message, ip, "userAgent", "createdAt"
      ) VALUES (
        ${makeId()}, ${input.type}, ${input.entity}, ${input.entityId}, ${input.actorId},
        ${input.conversationId ?? null}, ${input.clientId ?? null}, ${input.message},
        ${input.ip ?? null}, ${input.userAgent ?? null}, NOW()
      )
    `;
  } catch {
    // Audit persistence is best-effort, like the Nest API.
  }
}

function safeSettings(settings: ReturnType<typeof effectiveSettings>) {
  const { hasApiKey: _hasApiKey, ...safe } = settings;
  return { ...safe, hasApiKey: settings.hasApiKey };
}

async function probeModel(
  env: Env,
  input: { apiKey: string; baseUrl: string; model: string },
): Promise<{ ok: boolean; detail: string }> {
  if (!input.apiKey || !input.baseUrl || !input.model) {
    return { ok: false, detail: 'Нет ключа, base URL или модели' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`${input.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: input.model,
        ...chatCompletionOptions(input.model, 256, 0, 'none'),
        messages: [{ role: 'user', content: 'Reply with OK' }],
      }),
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;
    return response.ok
      ? { ok: true, detail: `Модель ${input.model} ответила` }
      : { ok: false, detail: payload?.error?.message || `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : 'probe failed' };
  } finally {
    clearTimeout(timeout);
  }
}

async function status(sql: Sql, env: Env) {
  const row = await readSettings(sql);
  const settings = effectiveSettings(row, env);
  const apiKey = await decryptApiKey(env, row?.apiKeyEncrypted);
  const baseUrl = settings.baseUrl.replace(/\/+$/, '');
  const model = settings.model.trim();
  const enabled = (env.AI_ENABLED ?? 'true').trim().toLowerCase() !== 'false' &&
    (env.AI_ENABLED ?? 'true').trim() !== '0' &&
    (env.AI_ENABLED ?? 'true').trim().toLowerCase() !== 'off';
  const configured = Boolean(apiKey && baseUrl && model);
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const used = row?.dailyRequestDate === day ? Number(row.dailyRequestCount) || 0 : 0;
  let reason = 'Готов к работе';
  if (!enabled) reason = 'AI_ENABLED=false в окружении API';
  else if (!apiKey) reason = 'Задайте OpenAI API key в разделе Автоматизация';
  else if (!settings.enabled) reason = 'ИИ отключён в настройках';
  else if (!baseUrl) reason = 'Не задан адрес API (base URL)';
  else if (!model) reason = 'Не задана модель';
  return {
    configured,
    enabled,
    ready: Boolean(configured && enabled),
    hasApiKey: Boolean(apiKey),
    provider: settings.provider,
    model: model || null,
    baseUrl: baseUrl || null,
    defaultMode: settings.defaultMode,
    reason,
    maxAutoMessages: settings.maxAutoMessages,
    dailyRequestCap: settings.dailyRequestCap,
    dailyRequestUsed: used,
    workingHours: `${settings.workingHoursStart}–${settings.workingHoursEnd}`,
  };
}

async function canViewConversation(sql: Sql, id: string, user: AuthUser) {
  const rows = await sql<Row[]>`
    SELECT c.id, c."channelId", c."clientId", c."leadId", c."assignedUserId",
      l."courseId", l."branchId", c.status::text AS status,
      ch.status::text AS "channelStatus", ch."isActive" AS "channelActive",
      cl.language::text AS language
    FROM conversations c
    JOIN channels ch ON ch.id = c."channelId"
    LEFT JOIN clients cl ON cl.id = c."clientId"
    LEFT JOIN leads l ON l.id = c."leadId"
    WHERE c.id = ${id}
  `;
  const conversation = rows[0];
  if (!conversation) throw notFound('Диалог не найден');
  if (user.role === 'MANAGER' && conversation.assignedUserId && conversation.assignedUserId !== user.id) {
    throw forbidden('Диалог закреплён за другим сотрудником');
  }
  return conversation;
}

export function createAiRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/ai/status', auth, requirePermission('ai:read'), async (c) => {
    const data = await withSql(c.env, getWaitUntil(c), (sql) => status(sql, c.env));
    return c.json(data);
  });

  routes.get('/ai/settings', auth, requirePermission('ai:read'), async (c) => {
    const settings = await withSql(c.env, getWaitUntil(c), async (sql) =>
      effectiveSettings(await readSettings(sql), c.env),
    );
    return c.json(safeSettings(settings));
  });

  /** «Инструкция по OQU для родителей»: the AI answers parents' OQU questions from this text. */
  routes.put('/ai/settings/oqu-instructions', auth, requirePermission('ai:write'), async (c) => {
    const body = parseBody(
      z.object({ text: z.string().max(20_000) }),
      await c.req.json().catch(() => null),
      'инструкция OQU',
    );
    await withSql(c.env, getWaitUntil(c), async (sql) => {
      await sql`INSERT INTO ai_settings (id, "updatedAt") VALUES ('singleton', NOW()) ON CONFLICT (id) DO NOTHING`;
      await sql`
        UPDATE ai_settings SET "oquParentInstructions" = ${body.text.trim()}, "updatedAt" = NOW()
        WHERE id = 'singleton'
      `;
    });
    return c.json({ ok: true, oquParentInstructions: body.text.trim() });
  });

  routes.patch('/ai/settings', auth, requirePermission('ai:write'), async (c) => {
    const body = parseBody(aiSettingsSchema, await c.req.json().catch(() => null), 'настройки ИИ');
    if (body.baseUrl && !/^https?:\/\//i.test(body.baseUrl)) {
      throw validationError('Адрес API должен начинаться с http:// или https://');
    }
    const actor = c.get('authUser');
    const meta = requestMeta(c);
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const keyEncrypted = body.apiKey?.trim()
        ? await encryptApiKey(c.env, body.apiKey.trim())
        : undefined;
      const current = await readSettings(sql);
      const handoffKeywords = normalizeStringArray(body.handoffKeywords);
      const handoffLiteral = toPgTextArrayLiteral(handoffKeywords);
      const rows = await sql<Row[]>`
        INSERT INTO ai_settings (
          id, enabled, provider, "baseUrl", model, "apiKeyEncrypted", temperature,
          "systemPromptRu", "systemPromptKk", "defaultMode", "workingHoursStart",
          "workingHoursEnd", "handoffKeywords", "maxAutoMessages", "dailyRequestCap",
          "dailyRequestCount", "dailyRequestDate", "updatedAt"
        ) VALUES (
          'singleton', TRUE, ${body.provider || 'openai'},
          ${body.baseUrl || DEFAULT_BASE_URL}, ${body.model || DEFAULT_MODEL},
          ${keyEncrypted ?? current?.apiKeyEncrypted ?? ''}, ${body.temperature},
          ${body.systemPromptRu || DEFAULT_SYSTEM_PROMPT_RU}, ${body.systemPromptKk || DEFAULT_SYSTEM_PROMPT_KK},
          'AUTO'::"AiMode", ${body.workingHoursStart ?? current?.workingHoursStart ?? '09:00'},
          ${body.workingHoursEnd ?? current?.workingHoursEnd ?? '20:00'},
          ${handoffLiteral}::text[], ${body.maxAutoMessages || 40},
          ${body.dailyRequestCap ?? current?.dailyRequestCap ?? 800},
          ${current?.dailyRequestCount ?? 0}, ${current?.dailyRequestDate ?? ''}, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          enabled = TRUE,
          provider = EXCLUDED.provider,
          "baseUrl" = EXCLUDED."baseUrl",
          model = EXCLUDED.model,
          "apiKeyEncrypted" = CASE WHEN ${Boolean(keyEncrypted)}
            THEN EXCLUDED."apiKeyEncrypted" ELSE ai_settings."apiKeyEncrypted" END,
          temperature = EXCLUDED.temperature,
          "systemPromptRu" = EXCLUDED."systemPromptRu",
          "systemPromptKk" = EXCLUDED."systemPromptKk",
          "defaultMode" = 'AUTO'::"AiMode",
          "workingHoursStart" = CASE WHEN ${body.workingHoursStart !== undefined}
            THEN EXCLUDED."workingHoursStart" ELSE ai_settings."workingHoursStart" END,
          "workingHoursEnd" = CASE WHEN ${body.workingHoursEnd !== undefined}
            THEN EXCLUDED."workingHoursEnd" ELSE ai_settings."workingHoursEnd" END,
          "handoffKeywords" = EXCLUDED."handoffKeywords",
          "maxAutoMessages" = EXCLUDED."maxAutoMessages",
          "dailyRequestCap" = CASE WHEN ${body.dailyRequestCap !== undefined}
            THEN EXCLUDED."dailyRequestCap" ELSE ai_settings."dailyRequestCap" END,
          "updatedAt" = NOW()
        RETURNING *
      `;
      const row = rows[0];
      const data = effectiveSettings(row, c.env);
      const apiKey = await decryptApiKey(c.env, row?.apiKeyEncrypted);
      const probe = apiKey
        ? await probeModel(c.env, { apiKey, baseUrl: data.baseUrl, model: data.model })
        : null;
      await audit(sql, {
        type: 'AI_SETTINGS_UPDATED', entity: 'AISettings', entityId: 'singleton',
        actorId: actor.id,
        message: `Настройки ИИ обновлены (AUTO, ${data.model}${keyEncrypted ? ', ключ обновлён' : ''}${probe ? `, probe=${probe.ok ? 'ok' : 'fail'}` : ''})`,
        ...meta,
      });
      const { hasApiKey: _hasApiKey, ...safe } = data;
      return { ...safe, hasApiKey: data.hasApiKey, probe };
    });
    return c.json(result);
  });

  routes.post('/ai/probe', auth, requirePermission('ai:write'), async (c) => {
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const row = await readSettings(sql);
      const settings = effectiveSettings(row, c.env);
      return probeModel(c.env, {
        apiKey: await decryptApiKey(c.env, row?.apiKeyEncrypted),
        baseUrl: settings.baseUrl,
        model: settings.model,
      });
    });
    return c.json(result);
  });

  routes.post('/ai/leads/:id/outreach', auth, requirePermission('ai:write'), async (c) => {
    const leadId = parseBody(idSchema, c.req.param('id'), 'id');
    const { runLeadOutreach } = await import('./lead-outreach');
    const result = await withSql(c.env, getWaitUntil(c), (sql) =>
      runLeadOutreach(c.env, sql, leadId),
    );
    return c.json(result);
  });

  routes.post('/ai/smoke', auth, requirePermission('ai:write'), async (c) => {
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const aiStatus = await status(sql, c.env);
      const probe = aiStatus.hasApiKey
        ? await probeModel(c.env, {
            apiKey: await decryptApiKey(c.env, (await readSettings(sql))?.apiKeyEncrypted),
            baseUrl: aiStatus.baseUrl ?? '',
            model: aiStatus.model ?? '',
          })
        : { ok: false, detail: 'no api key' };
      const [knowledge, automation] = await Promise.all([
        sql<{ count: number }[]>`SELECT count(*)::int AS count FROM knowledge_base WHERE "isActive" = TRUE`,
        sql<{ isEnabled: boolean }[]>`SELECT "isEnabled" FROM automation_rules WHERE key = 'AI_QUALIFY_LEAD'`,
      ]);
      const voucherGuard = true;
      return {
        status: aiStatus,
        probe,
        funnel: {
          voucherSeparateFromPayment: voucherGuard,
          aiCannotEnroll: voucherGuard,
          kbCount: knowledge[0]?.count ?? 0,
          automationAiQualify: automation[0]?.isEnabled ?? false,
        },
        readyForLiveMessenger: Boolean(aiStatus.ready && probe.ok),
      };
    });
    return c.json(result);
  });

  routes.get('/ai/knowledge', auth, requirePermission('ai:read'), async (c) => {
    const query = parseQuery(knowledgeQuerySchema, c);
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql<Row[]>`
      SELECT kb.*,
        CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title) END AS course,
        CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch
      FROM knowledge_base kb
      LEFT JOIN courses co ON co.id = kb."courseId"
      LEFT JOIN branches b ON b.id = kb."branchId"
      WHERE (${query.language ?? null}::text IS NULL OR kb.language::text = ${query.language ?? ''})
        AND (${query.category ?? null}::text IS NULL OR kb.category = ${query.category ?? ''})
        AND (
          ${query.search ?? null}::text IS NULL OR
          kb.question ILIKE '%' || ${query.search ?? ''} || '%' OR
          kb.answer ILIKE '%' || ${query.search ?? ''} || '%' OR
          kb.category ILIKE '%' || ${query.search ?? ''} || '%'
        )
      ORDER BY kb.category ASC, kb."sortOrder" ASC, kb."createdAt" DESC
      LIMIT 100
    `);
    return c.json(rows);
  });

  routes.post('/ai/knowledge', auth, requirePermission('ai:write'), async (c) => {
    const body = parseBody(knowledgeEntrySchema, await c.req.json().catch(() => null), 'запись базы знаний');
    const actor = c.get('authUser');
    const meta = requestMeta(c);
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await assertKnowledgeLinks(sql, body.courseId, body.branchId);
      const rows = await sql<Row[]>`
        INSERT INTO knowledge_base (
          id, category, question, answer, language, "courseId", "branchId",
          "isActive", "sortOrder", "updatedById", "createdAt", "updatedAt"
        ) VALUES (
          ${makeId()}, ${body.category}, ${body.question}, ${body.answer},
          ${body.language}::"Language", ${body.courseId ?? null}, ${body.branchId ?? null},
          ${body.isActive}, ${body.sortOrder}, ${actor.id}, NOW(), NOW()
        ) RETURNING *
      `;
      const entry = rows[0];
      if (!entry) throw serviceUnavailable('Не удалось создать запись базы знаний');
      await audit(sql, {
        type: 'KNOWLEDGE_CREATED', entity: 'KnowledgeBaseEntry', entityId: entry.id,
        actorId: actor.id, message: `Добавлена запись базы знаний: ${entry.question}`, ...meta,
      });
      return entry;
    });
    return c.json(result);
  });

  routes.patch('/ai/knowledge/:id', auth, requirePermission('ai:write'), async (c) => {
    const id = parseBody(idSchema, c.req.param('id'), 'id');
    const body = parseBody(knowledgeEntrySchema.partial(), await c.req.json().catch(() => null), 'запись базы знаний');
    if (Object.keys(body).length === 0) throw validationError('Нет полей для обновления');
    const actor = c.get('authUser');
    const meta = requestMeta(c);
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await sql<Row[]>`SELECT * FROM knowledge_base WHERE id = ${id}`;
      if (!current[0]) throw notFound('Запись базы знаний не найдена');
      await assertKnowledgeLinks(sql, body.courseId, body.branchId);
      const updated = await sql<Row[]>`
        UPDATE knowledge_base SET
          category = COALESCE(${body.category ?? null}, category),
          question = COALESCE(${body.question ?? null}, question),
          answer = COALESCE(${body.answer ?? null}, answer),
          language = COALESCE(${body.language ?? null}::"Language", language),
          "courseId" = CASE WHEN ${body.courseId !== undefined} THEN ${body.courseId ?? null} ELSE "courseId" END,
          "branchId" = CASE WHEN ${body.branchId !== undefined} THEN ${body.branchId ?? null} ELSE "branchId" END,
          "isActive" = COALESCE(${body.isActive ?? null}, "isActive"),
          "sortOrder" = COALESCE(${body.sortOrder ?? null}, "sortOrder"),
          "updatedById" = ${actor.id}, "updatedAt" = NOW()
        WHERE id = ${id} RETURNING *
      `;
      const entry = updated[0];
      if (!entry) throw notFound('Запись базы знаний не найдена');
      await audit(sql, {
        type: 'KNOWLEDGE_UPDATED', entity: 'KnowledgeBaseEntry', entityId: id,
        actorId: actor.id, message: `Обновлена запись базы знаний: ${entry.question}`, ...meta,
      });
      return entry;
    });
    return c.json(result);
  });

  routes.delete('/ai/knowledge/:id', auth, requirePermission('ai:write'), async (c) => {
    const id = parseBody(idSchema, c.req.param('id'), 'id');
    const actor = c.get('authUser');
    const meta = requestMeta(c);
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await sql<Row[]>`SELECT * FROM knowledge_base WHERE id = ${id}`;
      if (!current[0]) throw notFound('Запись базы знаний не найдена');
      await sql`DELETE FROM knowledge_base WHERE id = ${id}`;
      await audit(sql, {
        type: 'KNOWLEDGE_DELETED', entity: 'KnowledgeBaseEntry', entityId: id,
        actorId: actor.id, message: `Удалена запись базы знаний: ${current[0].question}`, ...meta,
      });
      return { ok: true };
    });
    return c.json(result);
  });

  routes.get('/ai/suggestions', auth, requirePermission('ai:read'), async (c) => {
    const query = parseQuery(suggestionsQuerySchema, c);
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql<Row[]>`
      SELECT s.*,
        json_build_object(
          'id', cv.id,
          'channel', CASE WHEN ch.id IS NULL THEN NULL ELSE json_build_object('type', ch.type::text, 'name', ch.name) END,
          'client', CASE WHEN cl.id IS NULL THEN NULL ELSE json_build_object('id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone) END
        ) AS conversation,
        CASE WHEN reviewer.id IS NULL THEN NULL ELSE json_build_object('id', reviewer.id, 'name', reviewer.name) END AS "reviewedBy"
      FROM ai_suggestions s
      JOIN conversations cv ON cv.id = s."conversationId"
      LEFT JOIN channels ch ON ch.id = cv."channelId"
      LEFT JOIN clients cl ON cl.id = cv."clientId"
      LEFT JOIN users reviewer ON reviewer.id = s."reviewedById"
      WHERE (${query.status ?? null}::text IS NULL OR s.status::text = ${query.status ?? ''})
        AND (${query.conversationId ?? null}::text IS NULL OR s."conversationId" = ${query.conversationId ?? ''})
      ORDER BY s."createdAt" DESC LIMIT ${query.limit}
    `);
    return c.json(rows);
  });

  routes.post('/ai/conversations/:id/suggest', auth, requirePermission('conversations:write'), async (c) => {
    const conversationId = parseBody(idSchema, c.req.param('id'), 'id');
    const user = c.get('authUser');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const conversation = await canViewConversation(sql, conversationId, user);
      const language = conversation.language || 'RU';
      const [settingsRow, messages, knowledge] = await Promise.all([
        readSettings(sql),
        sql<Row[]>`
          SELECT id, direction::text AS direction, text FROM messages
          WHERE "conversationId" = ${conversationId} AND "isInternalNote" = FALSE AND text <> ''
          ORDER BY "createdAt" DESC LIMIT 16
        `,
        sql<Row[]>`
          SELECT category, question, answer FROM knowledge_base
          WHERE "isActive" = TRUE AND language::text = ${language}
            AND ("courseId" IS NULL OR "courseId" = ${conversation.courseId ?? null})
            AND ("branchId" IS NULL OR "branchId" = ${conversation.branchId ?? null})
          ORDER BY "sortOrder" ASC, "createdAt" ASC LIMIT 60
        `,
      ]);
      const inbound = messages.find((message) => message.direction === 'INBOUND');
      if (!inbound) throw validationError('В диалоге ещё нет входящего сообщения');
      const settings = effectiveSettings(settingsRow, c.env);
      const apiKey = await decryptApiKey(c.env, settingsRow?.apiKeyEncrypted);
      const aiStatus = await status(sql, c.env);
      if (!aiStatus.ready || !apiKey) throw serviceUnavailable(aiStatus.reason || 'ИИ не настроен');
      const recent = [...messages].reverse();
      const system = [
        language === 'KK' ? settings.systemPromptKk || settings.systemPromptRu : settings.systemPromptRu,
        'Ответь только текстом ответа родителю, без markdown и без служебных комментариев.',
        'Цены, адреса и расписание используй только из базы знаний; не выдумывай факты.',
        `База знаний:\n${knowledge.map((entry) => `[${entry.category}] ${entry.question}\n${entry.answer}`).join('\n\n') || '(пусто)'}`,
      ].join('\n\n');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Number(c.env.AI_TIMEOUT_MS) || 45_000);
      let response: Response;
      try {
        response = await fetch(`${settings.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: settings.model,
            ...chatCompletionOptions(
              settings.model,
              /gpt-([5-9]|\d{2,})|gpt-.*luna|gpt-.*sol|gpt-.*terra|^o[0-9]/i.test(settings.model)
                ? 2000
                : 700,
              Math.min(Number(settings.temperature) || 0, 0.4),
            ),
            messages: [
              { role: 'system', content: system },
              ...recent.map((message) => ({
                role: message.direction === 'INBOUND' ? 'user' : 'assistant',
                content: String(message.text),
              })),
            ],
          }),
          signal: controller.signal,
        });
      } catch (error) {
        throw serviceUnavailable(error instanceof Error ? error.message : 'AI request failed');
      } finally {
        clearTimeout(timeout);
      }
      const payload = (await response.json().catch(() => null)) as
        | { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } }
        | null;
      if (!response.ok) throw serviceUnavailable(payload?.error?.message || `AI HTTP ${response.status}`);
      const proposedText = payload?.choices?.[0]?.message?.content?.trim();
      if (!proposedText) throw serviceUnavailable('Модель не вернула ответ');
      const rows = await sql<Row[]>`
        INSERT INTO ai_suggestions (
          id, "conversationId", "sourceMessageId", "proposedText", language, model, confidence,
          status, "createdAt"
        ) VALUES (
          ${makeId()}, ${conversationId}, ${inbound.id}, ${proposedText},
          ${language}::"Language", ${settings.model}, 0.8,
          'PENDING'::"SuggestionStatus", NOW()
        ) RETURNING *
      `;
      const suggestion = rows[0];
      if (!suggestion) throw serviceUnavailable('Не удалось создать предложение ИИ');
      await audit(sql, {
        type: 'AI_SUGGESTION_CREATED', entity: 'AISuggestion', entityId: suggestion.id,
        actorId: user.id, conversationId, message: 'ИИ подготовил ответ',
      });
      return suggestion;
    });
    return c.json(result);
  });

  routes.post('/ai/suggestions/:id/approve', auth, requirePermission('messages:send'), async (c) => {
    const id = parseBody(idSchema, c.req.param('id'), 'id');
    const body = parseBody(approveSuggestionSchema, await c.req.json().catch(() => null), 'ответ');
    const queue = c.env.MESSAGE_SEND_QUEUE;
    if (!queue) throw serviceUnavailable('Очередь отправки сообщений не настроена');
    const user = c.get('authUser');
    const meta = requestMeta(c);
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const approved = await sql.begin(async (tx) => {
      const found = await tx<Row[]>`
        SELECT s.*, cv."channelId", cv."clientId", cv."assignedUserId",
          ch.status::text AS "channelStatus", ch."isActive" AS "channelActive"
        FROM ai_suggestions s
        JOIN conversations cv ON cv.id = s."conversationId"
        JOIN channels ch ON ch.id = cv."channelId"
        WHERE s.id = ${id}
        FOR UPDATE OF s
      `;
      const suggestion = found[0];
      if (!suggestion) throw notFound('Предложение не найдено');
      if (user.role === 'MANAGER' && suggestion.assignedUserId && suggestion.assignedUserId !== user.id) {
        throw forbidden('Диалог закреплён за другим сотрудником');
      }
      if (suggestion.status !== 'PENDING') throw conflict('Предложение уже обработано');
      if (!suggestion.channelActive || suggestion.channelStatus !== 'CONNECTED') {
        throw conflict('Канал отключён. Включите его в разделе «Каналы».');
      }
      const finalText = (body.text ?? suggestion.proposedText).trim();
      if (!finalText) throw validationError('Ответ пустой');
      const messageId = makeId();
      await tx`
        INSERT INTO messages (
          id, "conversationId", "channelId", direction, type, text, status,
          "isInternalNote", "senderUserId", "aiGenerated", "createdAt"
        ) VALUES (
          ${messageId}, ${suggestion.conversationId}, ${suggestion.channelId},
          'OUTBOUND'::"MessageDirection", 'TEXT'::"MessageType", ${finalText},
          'PENDING'::"MessageStatus", FALSE, ${user.id}, FALSE, NOW()
        )
      `;
      try {
        await queue.send({ type: 'outbound-message', messageId });
      } catch {
        throw serviceUnavailable('Не удалось поставить сообщение в очередь отправки');
      }
      await tx`UPDATE conversations SET "lastMessageAt" = NOW(), "updatedAt" = NOW() WHERE id = ${suggestion.conversationId}`;
      const updated = await tx<Row[]>`
        UPDATE ai_suggestions SET status = 'APPROVED'::"SuggestionStatus",
          "proposedText" = ${finalText}, "reviewedById" = ${user.id}, "reviewedAt" = NOW()
        WHERE id = ${id} AND status = 'PENDING'::"SuggestionStatus" RETURNING *
      `;
      if (!updated[0]) throw conflict('Предложение уже обработано');
      return {
        suggestion: updated[0],
        conversationId: suggestion.conversationId,
        clientId: suggestion.clientId,
      };
      });
      await audit(sql, {
        type: 'AI_SUGGESTION_APPROVED', entity: 'AISuggestion', entityId: id,
        actorId: user.id, conversationId: approved.conversationId, clientId: approved.clientId,
        message: 'Ответ ИИ поставлен в очередь после проверки', ...meta,
      });
      return approved.suggestion;
    });
    return c.json(result);
  });

  routes.post('/ai/suggestions/:id/reject', auth, requirePermission('conversations:write'), async (c) => {
    const id = parseBody(idSchema, c.req.param('id'), 'id');
    const user = c.get('authUser');
    const meta = requestMeta(c);
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT s.*, cv."assignedUserId", cv."clientId"
        FROM ai_suggestions s JOIN conversations cv ON cv.id = s."conversationId"
        WHERE s.id = ${id}
      `;
      const suggestion = rows[0];
      if (!suggestion) throw notFound('Предложение не найдено');
      if (user.role === 'MANAGER' && suggestion.assignedUserId && suggestion.assignedUserId !== user.id) {
        throw forbidden('Диалог закреплён за другим сотрудником');
      }
      if (suggestion.status !== 'PENDING') throw conflict('Предложение уже обработано');
      const updated = await sql<Row[]>`
        UPDATE ai_suggestions SET status = 'REJECTED'::"SuggestionStatus",
          "reviewedById" = ${user.id}, "reviewedAt" = NOW()
        WHERE id = ${id} AND status = 'PENDING'::"SuggestionStatus" RETURNING *
      `;
      if (!updated[0]) throw conflict('Предложение уже обработано');
      await audit(sql, {
        type: 'AI_SUGGESTION_REJECTED', entity: 'AISuggestion', entityId: id,
        actorId: user.id, conversationId: suggestion.conversationId,
        message: 'Предложение ИИ отклонено', ...meta,
      });
      return updated[0];
    });
    return c.json(result);
  });

  routes.get('/ai/sales-overview', auth, requirePermission('analytics:view'), async (c) => {
    const query = parseQuery(salesQuerySchema, c);
    const data = await withSql(c.env, getWaitUntil(c), (sql) => salesOverview(sql, query.from, query.to));
    return c.json(data);
  });

  routes.post('/ai/director-chat', auth, requirePermission('ai:read'), async (c) => {
    const body = parseBody(directorChatSchema, await c.req.json().catch(() => null), 'вопрос');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const overview = await salesOverview(sql);
      const k = overview.kpis;
      const stamp = `Период: все время · CRM + ${overview.oqu.available ? 'OQU: импорт' : 'OQU: нет данных'} · Обновлено: ${overview.updatedAt}`;
      const statsFallback = `Всего заявок: ${k.totalLeads}, консультации: ${k.consultation}, оплата: ${k.awaitingPayment}, ваучер: ${k.awaitingVoucher}, выиграно: ${k.won}, проиграно: ${k.lost}, handoff: ${k.handoffs}. ${stamp}`;

      const row = await readSettings(sql);
      const settings = effectiveSettings(row, c.env);
      const apiKey = await decryptApiKey(c.env, row?.apiKeyEncrypted);
      const aiStatus = await status(sql, c.env);
      if (!aiStatus.ready || !apiKey) {
        return { answer: statsFallback, data: overview, mode: 'stats' as const };
      }

      const oquGroups = await sql<Array<{ name: string; direction: string | null; enrolledCount: number | null; orgName: string }>>`
        SELECT g.name, g.direction, g."enrolledCount", o.name AS "orgName"
        FROM oqu_groups g
        JOIN oqu_organizations o ON o.id = g."organizationId"
        WHERE o."isActive" = TRUE
        ORDER BY o.name ASC, g.name ASC
        LIMIT 50
      `.catch(() => []);
      const oquGroupsLine = oquGroups.length
        ? `\nГРУППЫ OQU: ${oquGroups.map((g) => `${g.orgName} — ${g.name} (${g.direction || 'Английский язык'}): ${g.enrolledCount ?? 0} уч.`).join('; ')}.`
        : '';
      const oquBlock = overview.oqu.available
        ? `OQU: ученики ${overview.oqu.totals.studentsTotal ?? 'н/д'}, активные ${overview.oqu.totals.studentsActive ?? 'н/д'}, группы ${overview.oqu.totals.groups ?? 'н/д'}, доход ${overview.oqu.totals.revenue ?? 'н/д'}.${oquGroupsLine}`
        : 'OQU: данных нет (нужен CSV/импорт контингента в разделе Аналитика).';
      const system = [
        'Ты — AI-помощник руководителя KADAMEDU CRM. Отвечай кратко по-русски, по делу.',
        'Используй только факты из блока ДАННЫЕ. Не выдумывай цифры. Если вопроса нет в данных — скажи об этом.',
        'Можно отвечать на приветствия и уточнять: заявки, конверсия, оплата, ваучер, handoff, OQU (контингент, группы, филиалы), цены программ.',
        'Ты НЕ открываешь раздел «Чаты» и не пишешь клиентам из этого окна. Автоответы родителям и движение канбана делает AI-менеджер в мессенджерах (AUTO).',
        `ДАННЫЕ CRM:\nВсего заявок: ${k.totalLeads}; консультации: ${k.consultation}; оплата: ${k.awaitingPayment}; ваучер: ${k.awaitingVoucher}; выиграно: ${k.won}; проиграно: ${k.lost}; handoff: ${k.handoffs}; конверсия: ${k.conversionPercent ?? 'н/д'}%; проигрыш 72ч: ${k.lostNoResponse72h}; явный отказ: ${k.lostRefusal}.\nТАРИФЫ: платное обучение — 20 000 ₸/мес за 1 ребёнка (все направления); с ваучером OQU (oqu-qosymsha.edu.kz) — бесплатно (Английский язык и Программирование).\nНАПРАВЛЕНИЯ: ментальная арифметика, информатика, английский, подготовка к школе, программирование, шахматы (робототехники нет).\n${oquBlock}\n${stamp}`,
      ].join('\n\n');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Number(c.env.AI_TIMEOUT_MS) || 45_000);
      try {
        const response = await fetch(`${settings.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: settings.model,
            ...chatCompletionOptions(
              settings.model,
              /gpt-([5-9]|\d{2,})|gpt-.*luna|gpt-.*sol|gpt-.*terra|^o[0-9]/i.test(settings.model)
                ? 1200
                : 500,
              Math.min(Number(settings.temperature) || 0.3, 0.5),
            ),
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: body.question },
            ],
          }),
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => null)) as
          | { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } }
          | null;
        const answer = payload?.choices?.[0]?.message?.content?.trim();
        if (!response.ok || !answer) {
          return {
            answer: statsFallback,
            data: overview,
            mode: 'stats' as const,
            warning: payload?.error?.message || `AI HTTP ${response.status}`,
          };
        }
        return { answer, data: overview, mode: 'llm' as const };
      } catch (error) {
        return {
          answer: statsFallback,
          data: overview,
          mode: 'stats' as const,
          warning: error instanceof Error ? error.message : 'AI request failed',
        };
      } finally {
        clearTimeout(timeout);
      }
    });
    return c.json(result);
  });

  return routes;
}

async function assertKnowledgeLinks(sql: Sql, courseId?: string | null, branchId?: string | null) {
  if (courseId) {
    const rows = await sql`SELECT id FROM courses WHERE id = ${courseId}`;
    if (!rows[0]) throw validationError('Направление не найдено');
  }
  if (branchId) {
    const rows = await sql`SELECT id FROM branches WHERE id = ${branchId}`;
    if (!rows[0]) throw validationError('Филиал не найден');
  }
}

function sumNullable(values: Array<number | string | null | undefined>): number | null {
  const numeric = values.filter((value): value is number | string => value !== null && value !== undefined);
  return numeric.length ? numeric.reduce<number>((sum, value) => sum + Number(value), 0) : null;
}

async function oquAnalytics(sql: Sql) {
  const orgs = await sql<Row[]>`SELECT * FROM oqu_organizations WHERE "isActive" = TRUE ORDER BY name ASC`;
  const organizations = [];
  for (const org of orgs) {
    const [students, active, groups, payments, attendance] = await Promise.all([
      sql<{ count: number }[]>`SELECT count(*)::int AS count FROM oqu_students WHERE "organizationId" = ${org.id}`,
      sql<{ count: number }[]>`SELECT count(*)::int AS count FROM oqu_students WHERE "organizationId" = ${org.id} AND status = 'ACTIVE'`,
      sql<{ count: number }[]>`SELECT count(*)::int AS count FROM oqu_groups WHERE "organizationId" = ${org.id}`,
      sql<{ revenue: string | number | null; count: number }[]>`SELECT sum(amount) AS revenue, count(*)::int AS count FROM oqu_payments WHERE "organizationId" = ${org.id} AND kind IN ('PAYMENT', 'PAID')`,
      sql<{ present: number | null; absent: number | null }[]>`SELECT sum("presentCount")::int AS present, sum("absentCount")::int AS absent FROM oqu_attendance WHERE "organizationId" = ${org.id}`,
    ]);
    const present = Number(attendance[0]?.present ?? 0);
    const absent = Number(attendance[0]?.absent ?? 0);
    const revenue = payments[0]?.revenue;
    organizations.push({
      organizationId: org.id,
      code: org.code,
      name: org.name,
      address: org.address,
      studentsTotal: students[0]?.count || null,
      studentsActive: active[0]?.count || null,
      groups: groups[0]?.count || null,
      revenue: revenue == null ? null : Number(revenue),
      paymentsCount: payments[0]?.count || null,
      attendanceRate: present + absent > 0 ? Math.round((present / (present + absent)) * 1000) / 10 : null,
      absentCount: absent || null,
    });
  }
  const available = organizations.some((o) =>
    (o.studentsTotal ?? 0) > 0 || (o.groups ?? 0) > 0 || (o.paymentsCount ?? 0) > 0,
  );
  return {
    available,
    ...(available ? {} : { reason: 'Нет импортированных данных OQU. Загрузите CSV по организациям или запросите официальный API у поддержки OQU (+7 775 007-24-70).' }),
    updatedAt: new Date().toISOString(),
    organizations,
    totals: {
      studentsTotal: sumNullable(organizations.map((o) => o.studentsTotal)),
      studentsActive: sumNullable(organizations.map((o) => o.studentsActive)),
      groups: sumNullable(organizations.map((o) => o.groups)),
      revenue: sumNullable(organizations.map((o) => o.revenue)),
      paymentsCount: sumNullable(organizations.map((o) => o.paymentsCount)),
    },
  };
}

async function salesOverview(sql: Sql, from?: Date, to?: Date) {
  const [counts, aiMessages, oqu] = await Promise.all([
    sql<Array<{ status: string; lostReasonCode: string | null; total: number; handoffs: number }>>`
      SELECT status::text AS status, "lostReasonCode"::text AS "lostReasonCode",
        count(*)::int AS total,
        count(*) FILTER (WHERE "handoffAt" IS NOT NULL)::int AS handoffs
      FROM leads
      WHERE (${from ?? null}::timestamptz IS NULL OR "createdAt" >= ${from ?? null})
        AND (${to ?? null}::timestamptz IS NULL OR "createdAt" <= ${to ?? null})
      GROUP BY status, "lostReasonCode"
    `,
    sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM messages
      WHERE "aiGenerated" = TRUE
        AND (${from ?? null}::timestamptz IS NULL OR "createdAt" >= ${from ?? null})
        AND (${to ?? null}::timestamptz IS NULL OR "createdAt" <= ${to ?? null})
    `,
    oquAnalytics(sql),
  ]);
  const totalBy = (status: string) => counts.filter((row) => row.status === status).reduce((sum, row) => sum + Number(row.total), 0);
  const total = counts.reduce((sum, row) => sum + Number(row.total), 0);
  const won = totalBy('ENROLLED');
  const lost = totalBy('REJECTED');
  const closed = won + lost;
  return {
    period: { from: from?.toISOString() ?? null, to: to?.toISOString() ?? null },
    updatedAt: new Date().toISOString(),
    oqu,
    kpis: {
      totalLeads: total,
      consultation: totalBy('CONSULTATION'),
      awaitingPayment: totalBy('AWAITING_PAYMENT'),
      awaitingVoucher: totalBy('AWAITING_VOUCHER'),
      won,
      lost,
      lostRefusal: counts.filter((row) => row.status === 'REJECTED' && row.lostReasonCode === 'EXPLICIT_REFUSAL').reduce((sum, row) => sum + Number(row.total), 0),
      lostNoResponse72h: counts.filter((row) => row.status === 'REJECTED' && row.lostReasonCode === 'NO_RESPONSE_72H').reduce((sum, row) => sum + Number(row.total), 0),
      handoffs: counts.reduce((sum, row) => sum + Number(row.handoffs), 0),
      aiMessages: aiMessages[0]?.count ?? 0,
      conversionPercent: closed > 0 ? Math.round((won / closed) * 1000) / 10 : null,
    },
  };
}
