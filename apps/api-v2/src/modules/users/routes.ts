import {
  createUserSchema,
  resetUserPasswordSchema,
  ROLES,
  updateUserSchema,
} from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { conflict, forbidden, notFound, serviceUnavailable, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

type Row = Record<string, unknown> & { id: string };
const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(200).optional(),
  role: z.enum(ROLES).optional(),
  isActive: z.enum(['true', 'false']).optional().transform((value) =>
    value === undefined ? undefined : value === 'true',
  ),
});
const linkSchema = z.object({ supabaseAuthId: z.string().uuid() });

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function requestMeta(c: Context<AppEnv>) {
  return {
    ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

function requireAdminKey(env: Env): { url: string; key: string } {
  const base = env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const key = env.SUPABASE_SECRET_KEY?.trim();
  if (!base || !key) throw serviceUnavailable('Supabase Admin API не настроен');
  return { url: `${base}/auth/v1`, key };
}

async function supabaseAdminRequest<T>(
  env: Env,
  path: string,
  init: { method?: string; body?: unknown },
): Promise<T> {
  const { url, key } = requireAdminKey(env);
  let response: Response;
  try {
    response = await fetch(`${url}/${path.replace(/^\/+/, '')}`, {
      method: init.method ?? 'GET',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw serviceUnavailable('Supabase Admin API временно недоступен');
  }
  const payload = (await response.json().catch(() => null)) as T | null;
  if (response.status === 409 || response.status === 422) {
    throw conflict('Пользователь с таким email уже существует в Supabase Auth');
  }
  if (!response.ok) {
    throw serviceUnavailable('Не удалось выполнить операцию Supabase Admin API');
  }
  if (!payload) throw serviceUnavailable('Supabase Admin API вернул некорректный ответ');
  return payload;
}

async function writeAudit(
  sql: unknown,
  input: { type: string; userId: string; actorId: string; message: string; meta?: unknown; ip?: string; userAgent?: string },
) {
  const executor = sql as any;
  await executor`
    INSERT INTO activities (
      id, type, entity, "entityId", "actorId", message, meta, ip, "userAgent", "createdAt"
    ) VALUES (
      ${makeId()}, ${input.type}, 'User', ${input.userId}, ${input.actorId}, ${input.message},
      ${input.meta ? JSON.stringify(input.meta) : null}::jsonb, ${input.ip ?? null},
      ${input.userAgent ?? null}, NOW()
    )
  `;
}

async function getUser(sql: Sql, id: string): Promise<Row | null> {
  const rows = await sql<Row[]>`
    SELECT
      u.id, u.email, u.name, u.phone, u.role::text AS role, u."branchId", u."avatarUrl",
      u."isActive", u."lastLoginAt", u."createdAt",
      (u.supabase_auth_id IS NOT NULL) AS "authLinked",
      CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch
    FROM users u
    LEFT JOIN branches b ON b.id = u."branchId"
    WHERE u.id = ${id}
  `;
  return rows[0] ?? null;
}

export function createUserRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);
  const read = requirePermission('managers:read');
  const write = requirePermission('managers:write');

  routes.get('/users', auth, read, async (c) => {
    const parsed = listSchema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
    if (!parsed.success) throw validationError('Некорректные параметры списка', parsed.error.flatten());
    const query = parsed.data;
    const offset = (query.page - 1) * query.pageSize;
    const items = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const [rows, totals] = await Promise.all([
        sql<Row[]>`
          SELECT
            u.id, u.email, u.name, u.phone, u.role::text AS role, u."branchId", u."avatarUrl",
            u."isActive", u."lastLoginAt", u."createdAt",
            (u.supabase_auth_id IS NOT NULL) AS "authLinked",
            CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch
          FROM users u
          LEFT JOIN branches b ON b.id = u."branchId"
          WHERE (
            ${query.search ?? null}::text IS NULL OR
            u.name ILIKE '%' || ${query.search ?? ''} || '%' OR
            u.email ILIKE '%' || ${query.search ?? ''} || '%' OR
            COALESCE(u.phone, '') ILIKE '%' || ${query.search ?? ''} || '%'
          )
          AND (${query.role ?? null}::text IS NULL OR u.role::text = ${query.role ?? ''})
          AND u."isActive" = COALESCE(${query.isActive ?? null}::boolean, u."isActive")
          ORDER BY u.role, u.name
          LIMIT ${query.pageSize} OFFSET ${offset}
        `,
        sql<{ total: number }[]>`
          SELECT count(*)::int AS total FROM users u
          WHERE (
            ${query.search ?? null}::text IS NULL OR
            u.name ILIKE '%' || ${query.search ?? ''} || '%' OR
            u.email ILIKE '%' || ${query.search ?? ''} || '%' OR
            COALESCE(u.phone, '') ILIKE '%' || ${query.search ?? ''} || '%'
          )
          AND (${query.role ?? null}::text IS NULL OR u.role::text = ${query.role ?? ''})
          AND u."isActive" = COALESCE(${query.isActive ?? null}::boolean, u."isActive")
        `,
      ]);
      return { rows, total: totals[0]?.total ?? 0 };
    });
    return c.json({
      items: items.rows,
      total: items.total,
      page: query.page,
      pageSize: query.pageSize,
      pageCount: Math.ceil(items.total / query.pageSize),
    });
  });

  routes.get('/users/managers', auth, read, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT id, name, email, "branchId", "avatarUrl"
        FROM users WHERE role = 'MANAGER'::"Role" AND "isActive" = TRUE
        ORDER BY name
      `;
      return c.json(rows);
    }),
  );

  routes.post('/users', auth, write, async (c) => {
    const parsed = createUserSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw validationError('Некорректные данные пользователя', parsed.error.flatten());
    const body = parsed.data;
    const actor = c.get('authUser');
    const metadata = requestMeta(c);
    const authUser = await supabaseAdminRequest<{ id: string }>(c.env, 'admin/users', {
      method: 'POST',
      body: {
        email: body.email,
        password: body.password,
        email_confirm: true,
        user_metadata: { name: body.name },
      },
    });
    if (!authUser.id) throw serviceUnavailable('Supabase Admin API не вернул ID пользователя');

    try {
      const created = await withSql(c.env, getWaitUntil(c), async (sql) =>
        sql.begin(async (tx) => {
          const rows = await tx<Row[]>`
            INSERT INTO users (
              id, email, name, phone, role, "branchId", "isActive", "passwordHash",
              supabase_auth_id, "createdAt", "updatedAt"
            ) VALUES (
              ${makeId()}, ${body.email}, ${body.name}, ${body.phone ?? null},
              ${body.role}::"Role", ${body.branchId ?? null}, TRUE,
              'SUPABASE_AUTH_ONLY', ${authUser.id}::uuid, NOW(), NOW()
            )
            RETURNING id
          `;
          const user = rows[0];
          if (!user) throw new Error('CRM user insert returned no row');
          await writeAudit(tx, {
            type: 'USER_CREATED', userId: user.id, actorId: actor.id,
            message: `Создан сотрудник ${body.name} (${body.role})`, ...metadata,
          });
          return await getUser(tx as unknown as Sql, user.id);
        }),
      );
      return c.json(created, 201);
    } catch (error) {
      await supabaseAdminRequest(c.env, `admin/users/${authUser.id}`, { method: 'DELETE' }).catch(() => undefined);
      if (isUniqueViolation(error)) throw conflict('Пользователь с таким email уже существует');
      throw error;
    }
  });

  routes.patch('/users/:id', auth, write, async (c) => {
    const parsed = updateUserSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw validationError('Некорректные данные пользователя', parsed.error.flatten());
    const body = parsed.data;
    const id = c.req.param('id');
    const actor = c.get('authUser');
    if (id === actor.id && body.isActive === false) {
      throw validationError('Нельзя заблокировать собственную учётную запись');
    }

    const updated = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const currentRows = await tx<{ id: string; role: string; isActive: boolean }[]>`
          SELECT id, role::text AS role, "isActive" FROM users WHERE id = ${id} FOR UPDATE
        `;
        const current = currentRows[0];
        if (!current) throw notFound('Пользователь не найден');
        const demotesLastAdmin =
          current.role === 'ADMIN' &&
          ((body.role !== undefined && body.role !== 'ADMIN') || body.isActive === false);
        if (demotesLastAdmin) {
          const admins = await tx<{ count: number }[]>`
            SELECT count(*)::int AS count FROM users
            WHERE role = 'ADMIN'::"Role" AND "isActive" = TRUE AND id <> ${id}
          `;
          if ((admins[0]?.count ?? 0) === 0) {
            throw validationError('В системе должен остаться хотя бы один активный администратор');
          }
        }

        const fields = Object.entries(body).filter(([, value]) => value !== undefined);
        if (fields.length === 0) throw validationError('Нет полей для обновления');
        const assignments = fields.map(([key], index) =>
          key === 'role' ? `"role" = $${index + 1}::"Role"` : `"${key}" = $${index + 1}`,
        );
        const values = fields.map(([, value]) => value);
        const rows = (await (tx as any).unsafe(
          `UPDATE users SET ${assignments.join(', ')}, "updatedAt" = NOW() WHERE id = $${values.length + 1} RETURNING id`,
          [...values, id],
        )) as Row[];
        if (!rows[0]) throw notFound('Пользователь не найден');
        if (body.isActive === false) {
          await tx`UPDATE refresh_tokens SET "revokedAt" = NOW() WHERE "userId" = ${id} AND "revokedAt" IS NULL`;
        }
        await writeAudit(tx, {
          type: 'USER_UPDATED', userId: id, actorId: actor.id,
          message: `Обновлён сотрудник ${body.name ?? current.id}`,
          meta: body, ...requestMeta(c),
        });
        return getUser(tx as unknown as Sql, id);
      }),
    );
    return c.json(updated);
  });

  routes.post('/users/:id/link-auth', auth, write, async (c) => {
    const parsed = linkSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw validationError('Укажите корректный Auth user UUID', parsed.error.flatten());
    const id = c.req.param('id');
    const crmUser = await withSql(c.env, getWaitUntil(c), (sql) => getUser(sql, id));
    if (!crmUser) throw notFound('Пользователь не найден');

    const authResponse = await supabaseAdminRequest<{ user?: { id?: string; email?: string }; id?: string; email?: string }>(
      c.env,
      `admin/users/${parsed.data.supabaseAuthId}`,
      {},
    );
    const authUser = authResponse.user ?? authResponse;
    if (authUser.id !== parsed.data.supabaseAuthId) throw notFound('Пользователь Supabase Auth не найден');
    if (
      typeof authUser.email !== 'string' ||
      authUser.email.trim().toLowerCase() !== String(crmUser.email).trim().toLowerCase()
    ) {
      throw conflict('Email CRM и Supabase Auth не совпадает; автоматическая привязка запрещена');
    }

    try {
      const linked = await withSql(c.env, getWaitUntil(c), async (sql) =>
        sql.begin(async (tx) => {
          const rows = await tx<Row[]>`
            UPDATE users
            SET supabase_auth_id = ${parsed.data.supabaseAuthId}::uuid, "updatedAt" = NOW()
            WHERE id = ${id}
              AND (supabase_auth_id IS NULL OR supabase_auth_id = ${parsed.data.supabaseAuthId}::uuid)
            RETURNING id
          `;
          if (!rows[0]) throw conflict('CRM-пользователь уже привязан к другой Auth-учётной записи');
          await writeAudit(tx, {
            type: 'USER_AUTH_LINKED', userId: id, actorId: c.get('authUser').id,
            message: 'CRM-пользователь явно связан с Supabase Auth',
            meta: { supabaseAuthId: parsed.data.supabaseAuthId }, ...requestMeta(c),
          });
          return getUser(tx as unknown as Sql, id);
        }),
      );
      return c.json(linked);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Эта Auth-учётная запись уже связана с другим CRM-пользователем');
      throw error;
    }
  });

  routes.post('/users/:id/reset-password', auth, write, async (c) => {
    if (c.get('authUser').role !== 'ADMIN') throw forbidden('Только ADMIN может сбросить пароль');
    const parsed = resetUserPasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw validationError('Некорректный новый пароль', parsed.error.flatten());
    const id = c.req.param('id');
    const user = await withSql(c.env, getWaitUntil(c), (sql) => getUser(sql, id));
    if (!user) throw notFound('Пользователь не найден');

    const authRows = await withSql(c.env, getWaitUntil(c), async (sql) => {
      return sql<{ supabase_auth_id: string | null }[]>`
        SELECT supabase_auth_id FROM users WHERE id = ${id}
      `;
    });
    const authId = authRows[0]?.supabase_auth_id;
    if (!authId) throw conflict('Сначала явно свяжите пользователя с Supabase Auth');
    await supabaseAdminRequest(c.env, `admin/users/${authId}`, {
      method: 'PUT',
      body: { password: parsed.data.newPassword },
    });
    await withSql(c.env, getWaitUntil(c), async (sql) => {
      await sql`UPDATE refresh_tokens SET "revokedAt" = NOW() WHERE "userId" = ${id} AND "revokedAt" IS NULL`;
      await writeAudit(sql, {
        type: 'USER_PASSWORD_RESET', userId: id, actorId: c.get('authUser').id,
        message: `Сброшен пароль сотрудника ${user.name}`, ...requestMeta(c),
      });
    });
    return c.json({ ok: true });
  });

  return routes;
}
