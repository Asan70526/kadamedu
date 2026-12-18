import {
  canViewAllRecords,
  childCreateSchema,
  childUpdateSchema,
  clientUpdateSchema,
} from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import type { AuthUser } from '../../auth/types';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { conflict, forbidden, notFound, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

type Row = Record<string, unknown> & { id: string; managerId?: unknown };
const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(200).optional(),
  branchId: z.string().trim().max(40).optional(),
  managerId: z.string().trim().max(40).optional(),
});

function newId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}
function parseBody<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(`Некорректные данные: ${label}`, result.error.flatten());
  return result.data;
}
function meta(c: Context<AppEnv>) {
  return {
    ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}
function assertClientAccess(user: AuthUser, client: { managerId?: unknown }) {
  if (
    !canViewAllRecords(user.role) &&
    client.managerId !== null &&
    client.managerId !== undefined &&
    client.managerId !== user.id
  ) {
    throw forbidden('Клиент закреплён за другим менеджером');
  }
}
async function writeAudit(
  sql: unknown,
  input: { type: string; clientId: string; actorId: string; message: string; ip?: string; userAgent?: string },
) {
  const executor = sql as any;
  await executor`
    INSERT INTO activities (id, type, entity, "entityId", "actorId", "clientId", message, ip, "userAgent", "createdAt")
    VALUES (${newId()}, ${input.type}, 'Client', ${input.clientId}, ${input.actorId}, ${input.clientId},
      ${input.message}, ${input.ip ?? null}, ${input.userAgent ?? null}, NOW())
  `;
}
function clientDetailQuery(sql: Sql, id: string) {
  return sql<Row[]>`
    SELECT c.*,
      CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch,
      CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'avatarUrl', u."avatarUrl") END AS manager,
      COALESCE((SELECT json_agg(json_build_object(
        'id', ch.id, 'name', ch.name, 'age', ch.age, 'birthDate', ch."birthDate", 'notes', ch.notes,
        '_count', json_build_object('leads', (SELECT count(*)::int FROM leads l WHERE l."childId" = ch.id),
                                   'students', (SELECT count(*)::int FROM students s WHERE s."childId" = ch.id))
      ) ORDER BY ch."createdAt") FROM children ch WHERE ch."clientId" = c.id), '[]'::json) AS children,
      COALESCE((SELECT json_agg(json_build_object(
        'id', l.id, 'number', l.number, 'status', l.status::text, 'createdAt', l."createdAt",
        'branch', CASE WHEN lb.id IS NULL THEN NULL ELSE json_build_object('id', lb.id, 'name', lb.name) END,
        'course', CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title) END,
        'manager', CASE WHEN lm.id IS NULL THEN NULL ELSE json_build_object('id', lm.id, 'name', lm.name) END
      ) ORDER BY l."createdAt" DESC) FROM leads l
        LEFT JOIN branches lb ON lb.id = l."branchId"
        LEFT JOIN courses co ON co.id = l."courseId"
        LEFT JOIN users lm ON lm.id = l."managerId"
        WHERE l."clientId" = c.id), '[]'::json) AS leads,
      COALESCE((SELECT json_agg(json_build_object(
        'id', conv.id, 'status', conv.status::text, 'aiEnabled', conv."aiEnabled",
        'aiMode', conv."aiMode"::text, 'lastMessageAt', conv."lastMessageAt",
        'channel', json_build_object('id', chan.id, 'type', chan.type::text, 'name', chan.name),
        'assignedUser', CASE WHEN cu.id IS NULL THEN NULL ELSE json_build_object('id', cu.id, 'name', cu.name) END,
        'messages', (SELECT json_agg(m.* ORDER BY m."createdAt" DESC) FROM (
          SELECT id, direction::text, type::text, text, status::text, "createdAt"
          FROM messages WHERE "conversationId" = conv.id ORDER BY "createdAt" DESC LIMIT 1
        ) m)
      ) ORDER BY conv."lastMessageAt" DESC) FROM conversations conv
        JOIN channels chan ON chan.id = conv."channelId"
        LEFT JOIN users cu ON cu.id = conv."assignedUserId"
        WHERE conv."clientId" = c.id), '[]'::json) AS conversations,
      COALESCE((SELECT json_agg(json_build_object(
        'id', s.id, 'status', s.status::text, 'monthlyFee', s."monthlyFee",
        'enrolledAt', s."enrolledAt", 'course', CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title) END,
        'branch', CASE WHEN sb.id IS NULL THEN NULL ELSE json_build_object('id', sb.id, 'name', sb.name) END
      ) ORDER BY s."enrolledAt" DESC) FROM students s
        LEFT JOIN courses co ON co.id = s."courseId"
        LEFT JOIN branches sb ON sb.id = s."branchId"
        WHERE s."clientId" = c.id), '[]'::json) AS students,
      COALESCE((SELECT json_agg(a.* ORDER BY a."startsAt" DESC) FROM (
        SELECT id, type::text, status::text, title, "startsAt", "endsAt", notes
        FROM appointments WHERE "clientId" = c.id ORDER BY "startsAt" DESC LIMIT 20
      ) a), '[]'::json) AS appointments,
      COALESCE((SELECT json_agg(json_build_object(
        'id', a.id, 'type', a.type, 'entity', a.entity, 'entityId', a."entityId", 'message', a.message,
        'createdAt', a."createdAt",
        'actor', CASE WHEN au.id IS NULL THEN NULL ELSE json_build_object('id', au.id, 'name', au.name) END
      ) ORDER BY a."createdAt" DESC) FROM activities a LEFT JOIN users au ON au.id = a."actorId"
        WHERE a."clientId" = c.id LIMIT 50), '[]'::json) AS activities
    FROM clients c
    LEFT JOIN branches b ON b.id = c."branchId"
    LEFT JOIN users u ON u.id = c."managerId"
    WHERE c.id = ${id}
  `;
}

export function createClientRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/clients', auth, requirePermission('clients:read'), async (c) => {
    const parsed = listSchema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
    if (!parsed.success) throw validationError('Некорректные параметры списка', parsed.error.flatten());
    const query = parsed.data;
    const offset = (query.page - 1) * query.pageSize;
    const user = c.get('authUser');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const [items, totals] = await Promise.all([
        sql<Row[]>`
          SELECT c.*,
            CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch,
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl") END AS manager,
            COALESCE((SELECT json_agg(json_build_object('id', ch.id, 'name', ch.name, 'age', ch.age)
              ORDER BY ch."createdAt") FROM children ch WHERE ch."clientId" = c.id), '[]'::json) AS children,
            (SELECT json_build_object('id', l.id, 'number', l.number, 'status', l.status::text, 'createdAt', l."createdAt")
              FROM leads l WHERE l."clientId" = c.id ORDER BY l."createdAt" DESC LIMIT 1) AS leads,
            json_build_object(
              'leads', (SELECT count(*)::int FROM leads l WHERE l."clientId" = c.id),
              'students', (SELECT count(*)::int FROM students s WHERE s."clientId" = c.id),
              'conversations', (SELECT count(*)::int FROM conversations conv WHERE conv."clientId" = c.id)
            ) AS "_count"
          FROM clients c
          LEFT JOIN branches b ON b.id = c."branchId"
          LEFT JOIN users u ON u.id = c."managerId"
          WHERE (${canViewAllRecords(user.role)} OR c."managerId" IS NULL OR c."managerId" = ${user.id})
            AND (${query.branchId ?? null}::text IS NULL OR c."branchId" = ${query.branchId ?? ''})
            AND (${query.managerId ?? null}::text IS NULL OR c."managerId" = ${query.managerId ?? ''})
            AND (
              ${query.search ?? null}::text IS NULL OR
              c."parentName" ILIKE '%' || ${query.search ?? ''} || '%' OR
              c.phone ILIKE '%' || ${query.search ?? ''} || '%' OR
              c."phoneNormalized" ILIKE '%' || ${query.search ?? ''} || '%' OR
              COALESCE(c.email, '') ILIKE '%' || ${query.search ?? ''} || '%' OR
              EXISTS (SELECT 1 FROM children ch WHERE ch."clientId" = c.id AND ch.name ILIKE '%' || ${query.search ?? ''} || '%')
            )
          ORDER BY c."createdAt" DESC LIMIT ${query.pageSize} OFFSET ${offset}
        `,
        sql<{ total: number }[]>`
          SELECT count(*)::int AS total FROM clients c
          WHERE (${canViewAllRecords(user.role)} OR c."managerId" IS NULL OR c."managerId" = ${user.id})
            AND (${query.branchId ?? null}::text IS NULL OR c."branchId" = ${query.branchId ?? ''})
            AND (${query.managerId ?? null}::text IS NULL OR c."managerId" = ${query.managerId ?? ''})
            AND (
              ${query.search ?? null}::text IS NULL OR
              c."parentName" ILIKE '%' || ${query.search ?? ''} || '%' OR
              c.phone ILIKE '%' || ${query.search ?? ''} || '%' OR
              c."phoneNormalized" ILIKE '%' || ${query.search ?? ''} || '%' OR
              COALESCE(c.email, '') ILIKE '%' || ${query.search ?? ''} || '%' OR
              EXISTS (SELECT 1 FROM children ch WHERE ch."clientId" = c.id AND ch.name ILIKE '%' || ${query.search ?? ''} || '%')
            )
        `,
      ]);
      const total = totals[0]?.total ?? 0;
      return { items, total };
    });
    return c.json({
      items: result.items,
      total: result.total,
      page: query.page,
      pageSize: query.pageSize,
      pageCount: Math.ceil(result.total / query.pageSize),
    });
  });

  routes.get('/clients/:id', auth, requirePermission('clients:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await clientDetailQuery(sql, c.req.param('id'));
      const client = rows[0];
      if (!client) throw notFound('Клиент не найден');
      assertClientAccess(c.get('authUser'), client);
      return c.json(client);
    }),
  );

  routes.patch('/clients/:id', auth, requirePermission('clients:write'), async (c) => {
    const body = parseBody(clientUpdateSchema, await c.req.json().catch(() => null), 'клиент');
    const id = c.req.param('id');
    const user = c.get('authUser');
    const updated = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const rows = await tx<Row[]>`SELECT * FROM clients WHERE id = ${id} FOR UPDATE`;
        const current = rows[0];
        if (!current) throw notFound('Клиент не найден');
        assertClientAccess(user, current);
        if (body.managerId) {
          const managers = await tx<{ id: string }[]>`
            SELECT id FROM users WHERE id = ${body.managerId} AND "isActive" = TRUE AND role IN ('MANAGER'::"Role", 'ADMIN'::"Role")
          `;
          if (!managers[0]) throw validationError('Менеджер не найден');
        }
        const entries: Array<[string, unknown]> = Object.entries(body).filter(([, value]) => value !== undefined);
        if (body.broadcastOptOut !== undefined) {
          entries.push(['broadcastOptOutAt', body.broadcastOptOut ? new Date() : null]);
        }
        if (!entries.length) throw validationError('Нет полей для обновления');
        const values = entries.map(([, value]) => value);
        const assignments = entries.map(([key], index) => `"${key}" = $${index + 1}${key === 'language' ? '::"Language"' : ''}`);
        const changed = (await (tx as any).unsafe(
          `UPDATE clients SET ${assignments.join(', ')}, "updatedAt" = NOW() WHERE id = $${values.length + 1} RETURNING *`,
          [...values, id],
        )) as Row[];
        const client = changed[0];
        if (!client) throw notFound('Клиент не найден');
        await writeAudit(tx, {
          type: 'CLIENT_UPDATED', clientId: id, actorId: user.id,
          message: `Обновлена карточка клиента ${client.parentName}`, ...meta(c),
        });
        return client;
      }),
    );
    return c.json(updated);
  });

  routes.delete('/clients/:id', auth, requirePermission('clients:write'), async (c) => {
    const user = c.get('authUser');
    if (user.role !== 'ADMIN') throw forbidden('Удалять клиентов может только администратор.');
    const id = c.req.param('id');
    await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const client = await tx<{ id: string }[]>`SELECT id FROM clients WHERE id = ${id} FOR UPDATE`;
        if (!client[0]) throw notFound('Клиент не найден');
        const linked = await tx<{ hasLinks: boolean }[]>`
          SELECT (
            EXISTS (SELECT 1 FROM children WHERE "clientId" = ${id}) OR
            EXISTS (SELECT 1 FROM leads WHERE "clientId" = ${id}) OR
            EXISTS (SELECT 1 FROM students WHERE "clientId" = ${id}) OR
            EXISTS (SELECT 1 FROM conversations WHERE "clientId" = ${id}) OR
            EXISTS (SELECT 1 FROM appointments WHERE "clientId" = ${id}) OR
            EXISTS (SELECT 1 FROM broadcast_group_members WHERE "clientId" = ${id}) OR
            EXISTS (SELECT 1 FROM broadcast_recipients WHERE "clientId" = ${id})
          ) AS "hasLinks"
        `;
        if (linked[0]?.hasLinks !== false) {
          throw conflict('У клиента есть связанные записи. Удаление заблокировано, чтобы сохранить историю.');
        }

        await tx`DELETE FROM clients WHERE id = ${id}`;
        const requestMeta = meta(c);
        // Keep a record of who deleted the card, without copying its name or contact details.
        await tx`
          INSERT INTO activities (id, type, entity, "entityId", "actorId", message, ip, "userAgent", "createdAt")
          VALUES (${newId()}, 'CLIENT_DELETED', 'Client', ${id}, ${user.id},
            'Карточка клиента удалена', ${requestMeta.ip ?? null}, ${requestMeta.userAgent ?? null}, NOW())
        `;
      }),
    );
    return c.json({ ok: true });
  });

  routes.post('/clients/:id/children', auth, requirePermission('clients:write'), async (c) => {
    const body = parseBody(childCreateSchema, await c.req.json().catch(() => null), 'ребёнок');
    const id = c.req.param('id');
    const user = c.get('authUser');
    const child = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const clients = await tx<{ id: string; managerId: string | null }[]>`
          SELECT id, "managerId" FROM clients WHERE id = ${id} FOR UPDATE
        `;
        const client = clients[0];
        if (!client) throw notFound('Клиент не найден');
        assertClientAccess(user, client);
        const children = await tx<Row[]>`
          INSERT INTO children (id, "clientId", name, age, "birthDate", notes, "createdAt", "updatedAt")
          VALUES (${newId()}, ${id}, ${body.name}, ${body.age ?? null}, ${body.birthDate ?? null}, ${body.notes ?? ''}, NOW(), NOW())
          RETURNING *
        `;
        const created = children[0];
        if (!created) throw new Error('Child insert returned no row');
        await writeAudit(tx, {
          type: 'CHILD_CREATED', clientId: id, actorId: user.id,
          message: `Добавлен ребёнок ${created.name}`, ...meta(c),
        });
        return created;
      }),
    );
    return c.json(child, 201);
  });

  routes.patch('/clients/:id/children/:childId', auth, requirePermission('clients:write'), async (c) => {
    const body = parseBody(childUpdateSchema, await c.req.json().catch(() => null), 'ребёнок');
    const user = c.get('authUser');
    const clientId = c.req.param('id');
    const childId = c.req.param('childId');
    const child = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const clients = await tx<{ managerId: string | null }[]>`SELECT "managerId" FROM clients WHERE id = ${clientId}`;
        if (!clients[0]) throw notFound('Клиент не найден');
        assertClientAccess(user, clients[0]);
        const entries = Object.entries(body).filter(([, value]) => value !== undefined);
        if (!entries.length) throw validationError('Нет полей для обновления');
        const values = entries.map(([, value]) => value);
        const assignments = entries.map(([key], index) => `"${key}" = $${index + 1}`);
        const rows = (await (tx as any).unsafe(
          `UPDATE children SET ${assignments.join(', ')}, "updatedAt" = NOW() WHERE id = $${values.length + 1} AND "clientId" = $${values.length + 2} RETURNING *`,
          [...values, childId, clientId],
        )) as Row[];
        const updated = rows[0];
        if (!updated) throw notFound('Ребёнок не найден');
        await writeAudit(tx, {
          type: 'CHILD_UPDATED', clientId, actorId: user.id,
          message: `Обновлены данные ребёнка ${updated.name}`, ...meta(c),
        });
        return updated;
      }),
    );
    return c.json(child);
  });

  routes.delete('/clients/:id/children/:childId', auth, requirePermission('clients:write'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const clientId = c.req.param('id');
        const childId = c.req.param('childId');
        const user = c.get('authUser');
        const clients = await tx<{ managerId: string | null }[]>`SELECT "managerId" FROM clients WHERE id = ${clientId}`;
        if (!clients[0]) throw notFound('Клиент не найден');
        assertClientAccess(user, clients[0]);
        const children = await tx<Row[]>`SELECT * FROM children WHERE id = ${childId} AND "clientId" = ${clientId} FOR UPDATE`;
        const child = children[0];
        if (!child) throw notFound('Ребёнок не найден');
        const counts = await tx<{ count: number }[]>`
          SELECT (
            (SELECT count(*) FROM leads WHERE "childId" = ${childId}) +
            (SELECT count(*) FROM students WHERE "childId" = ${childId}) +
            (SELECT count(*) FROM appointments WHERE "childId" = ${childId})
          )::int AS count
        `;
        if ((counts[0]?.count ?? 0) > 0) {
          throw validationError('У ребёнка есть заявки, занятия или обучение. Удаление невозможно.');
        }
        await tx`DELETE FROM children WHERE id = ${childId}`;
        await writeAudit(tx, {
          type: 'CHILD_DELETED', clientId, actorId: user.id,
          message: `Удалён ребёнок ${child.name}`, ...meta(c),
        });
        return c.json({ ok: true });
      }),
    ),
  );

  return routes;
}
