import {
  CLOSED_LEAD_STATUSES,
  internalLeadCreateSchema,
  leadAssignSchema,
  leadCommentSchema,
  leadStatusUpdateSchema,
  leadUpdateSchema,
  LEAD_SOURCES,
  LEAD_STATUSES,
  normalizePhone,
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

const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(200).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  branchId: z.string().trim().max(40).optional(),
  managerId: z.string().trim().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const moveSchema = z.object({ status: z.enum(LEAD_STATUSES), position: z.coerce.number().finite() });
type Row = Record<string, any> & { id: string; managerId?: unknown };

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}
function parseBody<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(`Некорректные данные: ${label}`, result.error.flatten());
  return result.data;
}
function parseQuery<T>(schema: z.ZodType<T>, c: Context<AppEnv>): T {
  const result = schema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
  if (!result.success) throw validationError('Некорректные параметры запроса', result.error.flatten());
  return result.data;
}
function meta(c: Context<AppEnv>) {
  return {
    ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}
function inScope(user: AuthUser, lead: { managerId?: unknown }): boolean {
  return user.role !== 'MANAGER' || lead.managerId === null || lead.managerId === user.id;
}
async function writeActivity(
  sql: unknown,
  input: {
    type: string;
    leadId: string;
    clientId?: string | null;
    actorId?: string | null;
    message: string;
    meta?: unknown;
    ip?: string;
    userAgent?: string;
  },
) {
  const executor = sql as any;
  await executor`
    INSERT INTO activities (
      id, type, entity, "entityId", "actorId", "leadId", "clientId", message, meta, ip, "userAgent", "createdAt"
    ) VALUES (
      ${makeId()}, ${input.type}, 'Lead', ${input.leadId}, ${input.actorId ?? null},
      ${input.leadId}, ${input.clientId ?? null}, ${input.message},
      ${input.meta ? JSON.stringify(input.meta) : null}::jsonb, ${input.ip ?? null},
      ${input.userAgent ?? null}, NOW()
    )
  `;
}

async function selectLead(sql: Sql, id: string, detail = false): Promise<Row | null> {
  const extras = detail
    ? sql`
        , COALESCE((SELECT json_agg(h.* ORDER BY h."createdAt" DESC) FROM (
            SELECT sh.id, sh."fromStatus"::text AS "fromStatus", sh."toStatus"::text AS "toStatus",
              sh.note, sh."createdAt",
              CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS "changedBy"
            FROM lead_stage_history sh LEFT JOIN users u ON u.id = sh."changedById"
            WHERE sh."leadId" = l.id
          ) h), '[]'::json) AS history,
          COALESCE((SELECT json_agg(conv.* ORDER BY conv."lastMessageAt" DESC) FROM (
            SELECT cv.id, cv.status::text, cv."aiEnabled", cv."aiMode"::text, cv."lastMessageAt", cv."unreadCount",
              json_build_object('id', ch.id, 'type', ch.type::text, 'name', ch.name) AS channel,
              CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS "assignedUser"
            FROM conversations cv JOIN channels ch ON ch.id = cv."channelId"
              LEFT JOIN users u ON u.id = cv."assignedUserId" WHERE cv."leadId" = l.id
          ) conv), '[]'::json) AS conversations,
          COALESCE((SELECT json_agg(a.* ORDER BY a."startsAt" DESC) FROM (
            SELECT id, type::text, status::text, title, "startsAt", "endsAt", notes
            FROM appointments WHERE "leadId" = l.id ORDER BY "startsAt" DESC LIMIT 20
          ) a), '[]'::json) AS appointments,
          COALESCE((SELECT json_agg(act.* ORDER BY act."createdAt" DESC) FROM (
            SELECT a.id, a.type, a.message, a."createdAt",
              CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS actor
            FROM activities a LEFT JOIN users u ON u.id = a."actorId"
            WHERE a."leadId" = l.id ORDER BY a."createdAt" DESC LIMIT 50
          ) act), '[]'::json) AS activities
      `
    : sql``;
  const rows = await sql<Row[]>`
    SELECT l.*,
      json_build_object('id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone,
        'language', cl.language::text, 'tags', cl.tags) AS client,
      CASE WHEN ch.id IS NULL THEN NULL ELSE json_build_object('id', ch.id, 'name', ch.name, 'age', ch.age, 'birthDate', ch."birthDate") END AS child,
      CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch,
      CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title, 'slug', co.slug) END AS course,
      CASE WHEN p.id IS NULL THEN NULL ELSE json_build_object('id', p.id, 'title', p.title) END AS program,
      CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl") END AS manager,
      json_build_object(
        'conversations', (SELECT count(*)::int FROM conversations cv WHERE cv."leadId" = l.id),
        'appointments', (SELECT count(*)::int FROM appointments ap WHERE ap."leadId" = l.id)
      ) AS "_count"
      ${extras}
    FROM leads l
    JOIN clients cl ON cl.id = l."clientId"
    LEFT JOIN children ch ON ch.id = l."childId"
    LEFT JOIN branches b ON b.id = l."branchId"
    LEFT JOIN courses co ON co.id = l."courseId"
    LEFT JOIN programs p ON p.id = l."programId"
    LEFT JOIN users u ON u.id = l."managerId"
    WHERE l.id = ${id}
  `;
  return rows[0] ?? null;
}

async function getScopedLead(sql: Sql, user: AuthUser, id: string, detail = false): Promise<Row> {
  const lead = await selectLead(sql, id, detail);
  if (!lead) throw notFound('Заявка не найдена');
  if (!inScope(user, lead)) throw forbidden('Нет доступа к этой заявке');
  return lead;
}

async function nextPosition(sql: Sql): Promise<number> {
  const rows = await sql<{ position: number | null }[]>`
    SELECT max("kanbanPosition") AS position FROM leads WHERE status = 'NEW'::"LeadStatus"
  `;
  return Number(rows[0]?.position ?? 0) + 1000;
}

async function pickManager(sql: Sql, branchId: string): Promise<string | null> {
  const rows = await sql<{ id: string }[]>`
    SELECT u.id
    FROM users u
    LEFT JOIN leads l ON l."managerId" = u.id
      AND l.status NOT IN ('ENROLLED'::"LeadStatus", 'REJECTED'::"LeadStatus")
    WHERE u.role = 'MANAGER'::"Role" AND u."isActive" = TRUE
      AND (u."branchId" = ${branchId} OR u."branchId" IS NULL)
    GROUP BY u.id
    ORDER BY count(l.id), u.name
    LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

async function createInternal(
  sql: Sql,
  user: AuthUser,
  input: z.infer<typeof internalLeadCreateSchema>,
  requestMeta: ReturnType<typeof meta>,
): Promise<Row> {
  const phoneNormalized = normalizePhone(input.phone);
  const managerId = input.managerId ?? (
    user.role === 'MANAGER' ? user.id : await pickManager(sql, input.branchId)
  );
  return sql.begin(async (tx) => {
    const clients = await tx<Row[]>`SELECT * FROM clients WHERE "phoneNormalized" = ${phoneNormalized} FOR UPDATE`;
    let client = clients[0];
    if (!client) {
      const rows = await tx<Row[]>`
        INSERT INTO clients (
          id, "parentName", phone, "phoneNormalized", language, source, "branchId", "managerId",
          "lastContactAt", "createdAt", "updatedAt"
        ) VALUES (
          ${makeId()}, ${input.parentName}, ${input.phone}, ${phoneNormalized}, 'RU'::"Language",
          ${input.source}::"LeadSource", ${input.branchId}, ${managerId}, NOW(), NOW(), NOW()
        ) RETURNING *
      `;
      client = rows[0];
    }
    if (!client) throw new Error('Client creation failed');

    const childRows = await tx<Row[]>`
      SELECT * FROM children
      WHERE "clientId" = ${client.id} AND lower(name) = lower(${input.childName})
      ORDER BY "createdAt" LIMIT 1 FOR UPDATE
    `;
    let child = childRows[0];
    if (!child) {
      const children = await tx<Row[]>`
        INSERT INTO children (id, "clientId", name, age, "createdAt", "updatedAt")
        VALUES (${makeId()}, ${client.id}, ${input.childName}, ${input.childAge}, NOW(), NOW())
        RETURNING *
      `;
      child = children[0];
    } else if (!child.age) {
      await tx`UPDATE children SET age = ${input.childAge}, "updatedAt" = NOW() WHERE id = ${child.id}`;
      child.age = input.childAge;
    }
    if (!child) throw new Error('Child creation failed');
    const leadRows = await tx<Row[]>`
      INSERT INTO leads (
        id, "clientId", "childId", "branchId", "courseId", "managerId",
        "parentName", phone, "childName", "childAge", comment, source, status,
        "kanbanPosition", "paymentPath", "createdAt", "updatedAt"
      ) VALUES (
        ${makeId()}, ${client.id}, ${child.id}, ${input.branchId}, ${input.courseId}, ${managerId},
        ${input.parentName}, ${input.phone}, ${input.childName}, ${input.childAge}, ${input.comment ?? ''},
        ${input.source}::"LeadSource", 'NEW'::"LeadStatus", ${await nextPosition(tx as unknown as Sql)},
        'UNKNOWN'::"LeadPaymentPath", NOW(), NOW()
      ) RETURNING *
    `;
    const lead = leadRows[0];
    if (!lead) throw new Error('Lead creation failed');
    await tx`
      INSERT INTO lead_stage_history (id, "leadId", "toStatus", "changedById", note, "createdAt")
      VALUES (${makeId()}, ${lead.id}, 'NEW'::"LeadStatus", ${user.id}, 'Заявка создана вручную', NOW())
    `;
    await writeActivity(tx, {
      type: 'LEAD_CREATED', leadId: lead.id, clientId: client.id, actorId: user.id,
      message: `Создана заявка №${lead.number}`, ...requestMeta,
    });
    return (await selectLead(tx as unknown as Sql, lead.id)) ?? lead;
  });
}

export function createLeadRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/leads', auth, requirePermission('leads:read'), async (c) => {
    const query = parseQuery(listSchema, c);
    const user = c.get('authUser');
    const offset = (query.page - 1) * query.pageSize;
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT l.*,
          json_build_object('id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone,
            'language', cl.language::text, 'tags', cl.tags) AS client,
          CASE WHEN ch.id IS NULL THEN NULL ELSE json_build_object('id', ch.id, 'name', ch.name, 'age', ch.age) END AS child,
          CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch,
          CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title, 'slug', co.slug) END AS course,
          CASE WHEN p.id IS NULL THEN NULL ELSE json_build_object('id', p.id, 'title', p.title) END AS program,
          CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl") END AS manager,
          json_build_object(
            'conversations', (SELECT count(*)::int FROM conversations cv WHERE cv."leadId" = l.id),
            'appointments', (SELECT count(*)::int FROM appointments ap WHERE ap."leadId" = l.id)
          ) AS "_count"
        FROM leads l
        JOIN clients cl ON cl.id = l."clientId"
        LEFT JOIN children ch ON ch.id = l."childId"
        LEFT JOIN branches b ON b.id = l."branchId"
        LEFT JOIN courses co ON co.id = l."courseId"
        LEFT JOIN programs p ON p.id = l."programId"
        LEFT JOIN users u ON u.id = l."managerId"
        WHERE (${user.role !== 'MANAGER'} OR l."managerId" IS NULL OR l."managerId" = ${user.id})
          AND (${query.status ?? null}::text IS NULL OR l.status::text = ${query.status ?? ''})
          AND (${query.source ?? null}::text IS NULL OR l.source::text = ${query.source ?? ''})
          AND (${query.branchId ?? null}::text IS NULL OR l."branchId" = ${query.branchId ?? ''})
          AND (${query.managerId ?? null}::text IS NULL OR l."managerId" = ${query.managerId ?? ''})
          AND (${query.from ?? null}::timestamptz IS NULL OR l."createdAt" >= ${query.from ?? new Date(0)})
          AND (${query.to ?? null}::timestamptz IS NULL OR l."createdAt" <= ${query.to ?? new Date()})
          AND (
            ${query.search ?? null}::text IS NULL OR l."parentName" ILIKE '%' || ${query.search ?? ''} || '%' OR
            l."childName" ILIKE '%' || ${query.search ?? ''} || '%' OR l.phone ILIKE '%' || ${query.search ?? ''} || '%' OR
            (${/^\d+$/.test(query.search ?? '')} AND l.number = ${Number(query.search ?? 0)})
          )
        ORDER BY l."createdAt" DESC LIMIT ${query.pageSize} OFFSET ${offset}
      `;
      const totals = await sql<{ total: number }[]>`
        SELECT count(*)::int AS total FROM leads l
        WHERE (${user.role !== 'MANAGER'} OR l."managerId" IS NULL OR l."managerId" = ${user.id})
          AND (${query.status ?? null}::text IS NULL OR l.status::text = ${query.status ?? ''})
          AND (${query.source ?? null}::text IS NULL OR l.source::text = ${query.source ?? ''})
          AND (${query.branchId ?? null}::text IS NULL OR l."branchId" = ${query.branchId ?? ''})
          AND (${query.managerId ?? null}::text IS NULL OR l."managerId" = ${query.managerId ?? ''})
          AND (${query.from ?? null}::timestamptz IS NULL OR l."createdAt" >= ${query.from ?? new Date(0)})
          AND (${query.to ?? null}::timestamptz IS NULL OR l."createdAt" <= ${query.to ?? new Date()})
          AND (
            ${query.search ?? null}::text IS NULL OR l."parentName" ILIKE '%' || ${query.search ?? ''} || '%' OR
            l."childName" ILIKE '%' || ${query.search ?? ''} || '%' OR l.phone ILIKE '%' || ${query.search ?? ''} || '%' OR
            (${/^\d+$/.test(query.search ?? '')} AND l.number = ${Number(query.search ?? 0)})
          )
      `;
      return { rows, total: totals[0]?.total ?? 0 };
    });
    return c.json({
      items: result.rows, total: result.total, page: query.page,
      pageSize: query.pageSize, pageCount: Math.ceil(result.total / query.pageSize),
    });
  });

  routes.get('/leads/board-summary', auth, requirePermission('leads:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const user = c.get('authUser');
      const counts = await sql<{ status: string; count: number }[]>`
        SELECT status::text AS status, count(*)::int AS count FROM leads l
        WHERE (${user.role !== 'MANAGER'} OR l."managerId" IS NULL OR l."managerId" = ${user.id})
        GROUP BY status
      `;
      const map = new Map(counts.map((item) => [item.status, item.count]));
      return c.json({
        columns: LEAD_STATUSES.map((status) => ({ status, count: map.get(status) ?? 0, items: [] })),
        total: counts.reduce((sum, item) => sum + item.count, 0),
      });
    }),
  );

  routes.get('/leads/board', auth, requirePermission('leads:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const user = c.get('authUser');
      const [items, counts] = await Promise.all([
        sql<Row[]>`
          SELECT l.*,
            json_build_object('id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone, 'language', cl.language::text) AS client,
            CASE WHEN ch.id IS NULL THEN NULL ELSE json_build_object('id', ch.id, 'name', ch.name, 'age', ch.age) END AS child,
            CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch,
            CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title, 'slug', co.slug) END AS course,
            CASE WHEN p.id IS NULL THEN NULL ELSE json_build_object('id', p.id, 'title', p.title) END AS program,
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl") END AS manager,
            json_build_object('conversations', (SELECT count(*)::int FROM conversations cv WHERE cv."leadId" = l.id)) AS "_count"
          FROM leads l JOIN clients cl ON cl.id = l."clientId"
          LEFT JOIN children ch ON ch.id = l."childId"
          LEFT JOIN branches b ON b.id = l."branchId"
          LEFT JOIN courses co ON co.id = l."courseId"
          LEFT JOIN programs p ON p.id = l."programId"
          LEFT JOIN users u ON u.id = l."managerId"
          WHERE (${user.role !== 'MANAGER'} OR l."managerId" IS NULL OR l."managerId" = ${user.id})
          ORDER BY l."kanbanPosition", l."createdAt" DESC LIMIT 500
        `,
        sql<{ status: string; count: number }[]>`
          SELECT status::text AS status, count(*)::int AS count FROM leads l
          WHERE (${user.role !== 'MANAGER'} OR l."managerId" IS NULL OR l."managerId" = ${user.id})
          GROUP BY status
        `,
      ]);
      const countsByStatus = new Map(counts.map((item) => [item.status, item.count]));
      return c.json({
        columns: LEAD_STATUSES.map((status) => ({
          status,
          count: countsByStatus.get(status) ?? 0,
          items: items.filter((lead) => lead.status === status),
        })),
        total: counts.reduce((sum, item) => sum + item.count, 0),
      });
    }),
  );

  routes.get('/leads/:id', auth, requirePermission('leads:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      c.json(await getScopedLead(sql, c.get('authUser'), c.req.param('id'), true)),
    ),
  );

  routes.post('/leads', auth, requirePermission('leads:write'), async (c) => {
    const body = parseBody(internalLeadCreateSchema, await c.req.json().catch(() => null), 'заявка');
    const lead = await withSql(c.env, getWaitUntil(c), (sql) =>
      createInternal(sql, c.get('authUser'), body, meta(c)),
    );
    if (lead?.id) {
      try {
        const { enqueueLeadOutreach } = await import('../ai/lead-outreach');
        await enqueueLeadOutreach(c.env, String(lead.id));
      } catch {
        // best-effort
      }
    }
    return c.json(lead, 201);
  });

  routes.patch('/leads/:id', auth, requirePermission('leads:write'), async (c) => {
    const body = parseBody(leadUpdateSchema, await c.req.json().catch(() => null), 'заявка');
    const user = c.get('authUser');
    const id = c.req.param('id');
    const lead = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const current = await getScopedLead(tx as unknown as Sql, user, id);
        if (body.phone) {
          const normalized = normalizePhone(body.phone);
          const other = await tx<Row[]>`
            SELECT id FROM clients WHERE "phoneNormalized" = ${normalized} AND id <> ${current.clientId} LIMIT 1
          `;
          if (other[0]) throw conflict('Клиент с таким телефоном уже существует. Используйте существующую карточку.');
          await tx`UPDATE clients SET phone = ${body.phone}, "phoneNormalized" = ${normalized}, "updatedAt" = NOW() WHERE id = ${current.clientId}`;
        }
        const data = { ...body } as Record<string, unknown>;
        delete data.phone;
        const entries = Object.entries(data).filter(([, value]) => value !== undefined);
        if (entries.length) {
          const values = entries.map(([, value]) => value);
          const assignments = entries.map(([key], index) =>
            `"${key}" = $${index + 1}${key === 'branchId' ? '::text' : ''}`,
          );
          const updated = (await (tx as any).unsafe(
            `UPDATE leads SET ${assignments.join(', ')}, "updatedAt" = NOW() WHERE id = $${values.length + 1} RETURNING id`,
            [...values, id],
          )) as Row[];
          if (!updated[0]) throw notFound('Заявка не найдена');
        } else if (!body.phone) {
          throw validationError('Нет полей для обновления');
        }
        await writeActivity(tx, {
          type: 'LEAD_UPDATED', leadId: id, clientId: String(current.clientId), actorId: user.id,
          message: `Обновлена заявка №${current.number}`, ...meta(c),
        });
        return getScopedLead(tx as unknown as Sql, user, id);
      }),
    );
    return c.json(lead);
  });

  routes.patch('/leads/:id/status', auth, requirePermission('leads:write'), async (c) => {
    const body = parseBody(leadStatusUpdateSchema, await c.req.json().catch(() => null), 'статус заявки');
    const user = c.get('authUser');
    const id = c.req.param('id');
    const lead = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const current = await getScopedLead(tx as unknown as Sql, user, id);
        const changed = current.status !== body.status;
        const closed = CLOSED_LEAD_STATUSES.includes(body.status);
        const rows = await tx<Row[]>`
          UPDATE leads SET
            status = ${body.status}::"LeadStatus",
            "closedAt" = CASE WHEN ${closed} THEN NOW() ELSE NULL END,
            "lostReason" = CASE WHEN ${body.status === 'REJECTED'} THEN ${body.lostReason ?? body.lostReasonCode ?? null} ELSE NULL END,
            "lostReasonCode" = CASE WHEN ${body.status === 'REJECTED'} THEN ${body.lostReasonCode ?? null}::"LeadLostReasonCode" ELSE NULL END,
            "paymentPath" = COALESCE(${body.paymentPath ?? null}::"LeadPaymentPath", "paymentPath"),
            "wonReasonCode" = CASE WHEN ${body.status === 'ENROLLED' && body.wonReasonCode !== undefined}
              THEN ${body.wonReasonCode ?? null} ELSE "wonReasonCode" END,
            "updatedAt" = NOW()
          WHERE id = ${id} RETURNING *
        `;
        const updated = rows[0];
        if (!updated) throw notFound('Заявка не найдена');
        if (changed) {
          await tx`
            INSERT INTO lead_stage_history (id, "leadId", "fromStatus", "toStatus", "changedById", note, "createdAt")
            VALUES (${makeId()}, ${id}, ${current.status}::"LeadStatus", ${body.status}::"LeadStatus", ${user.id}, ${body.note ?? ''}, NOW())
          `;
          if (body.status === 'ENROLLED' && current.childId) {
            await (tx as any)`
              INSERT INTO students (id, "clientId", "childId", "courseId", "branchId", "managerId", status, "enrolledAt", notes, "createdAt", "updatedAt")
              SELECT ${makeId()}, ${current.clientId}, ${current.childId}, ${current.courseId},
                ${current.branchId}, ${current.managerId}, 'ACTIVE'::"StudentStatus", NOW(), '', NOW(), NOW()
              WHERE NOT EXISTS (
                SELECT 1 FROM students WHERE "childId" = ${current.childId}
                  AND ("courseId" = ${current.courseId} OR ("courseId" IS NULL AND ${current.courseId} IS NULL))
              )
            `;
          }
        }
        await writeActivity(tx, {
          type: 'LEAD_STATUS_CHANGED', leadId: id, clientId: String(current.clientId), actorId: user.id,
          message: `Статус заявки №${current.number}: ${current.status} → ${body.status}`,
          meta: { from: current.status, to: body.status, note: body.note ?? '', lostReasonCode: body.lostReasonCode ?? null, paymentPath: body.paymentPath ?? null, wonReasonCode: body.wonReasonCode ?? null },
          ...meta(c),
        });
        return getScopedLead(tx as unknown as Sql, user, id);
      }),
    );
    return c.json(lead);
  });

  routes.patch('/leads/:id/move', auth, requirePermission('leads:write'), async (c) => {
    const body = parseBody(moveSchema, await c.req.json().catch(() => null), 'позиция заявки');
    const user = c.get('authUser');
    const id = c.req.param('id');
    const lead = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const current = await getScopedLead(tx as unknown as Sql, user, id);
        const changed = current.status !== body.status;
        const rows = await tx<Row[]>`
          UPDATE leads SET status = ${body.status}::"LeadStatus", "kanbanPosition" = ${body.position},
            "closedAt" = CASE WHEN ${CLOSED_LEAD_STATUSES.includes(body.status)} THEN NOW() ELSE NULL END,
            "updatedAt" = NOW()
          WHERE id = ${id} RETURNING *
        `;
        const updated = rows[0];
        if (!updated) throw notFound('Заявка не найдена');
        if (changed) {
          await tx`
            INSERT INTO lead_stage_history (id, "leadId", "fromStatus", "toStatus", "changedById", note, "createdAt")
            VALUES (${makeId()}, ${id}, ${current.status}::"LeadStatus", ${body.status}::"LeadStatus", ${user.id}, 'Перемещено в воронке', NOW())
          `;
          await writeActivity(tx, {
            type: 'LEAD_MOVED', leadId: id, clientId: String(current.clientId), actorId: user.id,
            message: `Заявка №${current.number}: ${current.status} → ${body.status}`, ...meta(c),
          });
        }
        return getScopedLead(tx as unknown as Sql, user, id);
      }),
    );
    return c.json(lead);
  });

  routes.patch('/leads/:id/assign', auth, requirePermission('leads:assign'), async (c) => {
    const body = parseBody(leadAssignSchema, await c.req.json().catch(() => null), 'назначение');
    const user = c.get('authUser');
    const id = c.req.param('id');
    const lead = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const current = await getScopedLead(tx as unknown as Sql, user, id);
        if (body.managerId) {
          const manager = await tx<Row[]>`
            SELECT id FROM users WHERE id = ${body.managerId} AND "isActive" = TRUE
              AND role IN ('MANAGER'::"Role", 'ADMIN'::"Role")
          `;
          if (!manager[0]) throw validationError('Менеджер не найден или заблокирован');
        }
        const rows = await tx<Row[]>`UPDATE leads SET "managerId" = ${body.managerId}, "updatedAt" = NOW() WHERE id = ${id} RETURNING *`;
        await tx`UPDATE clients SET "managerId" = ${body.managerId}, "updatedAt" = NOW() WHERE id = ${current.clientId}`;
        if (body.managerId) {
          await tx`
            INSERT INTO notifications (id, "userId", type, title, body, entity, "entityId", "createdAt")
            VALUES (${makeId()}, ${body.managerId}, 'LEAD_ASSIGNED', ${`Вам назначена заявка №${current.number}`},
              ${`${current.parentName} · ${current.childName}`}, 'Lead', ${id}, NOW())
          `;
        }
        await writeActivity(tx, {
          type: 'LEAD_ASSIGNED', leadId: id, clientId: String(current.clientId), actorId: user.id,
          message: body.managerId ? `Заявка №${current.number} назначена менеджеру` : `Заявка №${current.number} снята с менеджера`,
          ...meta(c),
        });
        return getScopedLead(tx as unknown as Sql, user, id);
      }),
    );
    return c.json(lead);
  });

  routes.post('/leads/:id/comments', auth, requirePermission('leads:write'), async (c) => {
    const body = parseBody(leadCommentSchema, await c.req.json().catch(() => null), 'комментарий');
    const user = c.get('authUser');
    const activity = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await getScopedLead(sql, user, c.req.param('id'));
      const rows = await sql<Row[]>`
        INSERT INTO activities (id, type, entity, "entityId", "actorId", "leadId", "clientId", message, ip, "userAgent", "createdAt")
        VALUES (${makeId()}, 'LEAD_COMMENT', 'Lead', ${current.id}, ${user.id}, ${current.id}, ${current.clientId},
          ${body.text}, ${meta(c).ip ?? null}, ${meta(c).userAgent ?? null}, NOW())
        RETURNING *
      `;
      return rows[0];
    });
    return c.json(activity);
  });

  routes.delete('/leads/:id', auth, requirePermission('leads:delete'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const current = await getScopedLead(tx as unknown as Sql, c.get('authUser'), c.req.param('id'));
        await tx`DELETE FROM leads WHERE id = ${current.id}`;
        const message = `Удалена заявка №${current.number}`;
        await tx`
          INSERT INTO activities (
            id, type, entity, "entityId", "actorId", "clientId", message, ip, "userAgent", "createdAt"
          ) VALUES (
            ${makeId()}, 'LEAD_DELETED', 'Lead', ${current.id}, ${c.get('authUser').id},
            ${current.clientId}, ${message},
            ${meta(c).ip ?? null}, ${meta(c).userAgent ?? null}, NOW()
          )
        `;
        return c.json({ ok: true });
      }),
    ),
  );

  return routes;
}
