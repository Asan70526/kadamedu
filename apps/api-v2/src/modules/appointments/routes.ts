import { canViewAllRecords } from '@kadamedu/shared';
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

const baseSchema = z.object({
  title: z.string().trim().max(200).optional().default(''),
  type: z.enum(['TRIAL', 'REGULAR', 'CONSULTATION']).default('TRIAL'),
  status: z.enum(['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).default('SCHEDULED'),
  clientId: z.string().trim().min(1).nullable().optional(),
  childId: z.string().trim().min(1).nullable().optional(),
  leadId: z.string().trim().min(1).nullable().optional(),
  studentId: z.string().trim().min(1).nullable().optional(),
  courseId: z.string().trim().min(1).nullable().optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
  managerId: z.string().trim().min(1).nullable().optional(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  notes: z.string().trim().max(3000).optional().default(''),
});
const createSchema = baseSchema.refine((value) => value.endsAt > value.startsAt, {
  message: 'Время окончания должно быть позже начала',
  path: ['endsAt'],
});
const updateSchema = baseSchema.partial();
const listSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  branchId: z.string().trim().max(40).optional(),
  courseId: z.string().trim().max(40).optional(),
  managerId: z.string().trim().max(40).optional(),
  status: z.enum(['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional(),
  type: z.enum(['TRIAL', 'REGULAR', 'CONSULTATION']).optional(),
});
const statusSchema = z.object({
  status: z.enum(['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']),
  note: z.string().trim().max(1000).optional(),
});
type Row = Record<string, unknown> & {
  id: string;
  managerId?: unknown;
  branchId?: unknown;
};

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
async function getAppointment(sql: Sql, id: string, user?: AuthUser): Promise<Row | null> {
  const rows = await sql<Row[]>`
    SELECT a.*,
      CASE WHEN cl.id IS NULL THEN NULL ELSE json_build_object('id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone) END AS client,
      CASE WHEN ch.id IS NULL THEN NULL ELSE json_build_object('id', ch.id, 'name', ch.name, 'age', ch.age) END AS child,
      CASE WHEN l.id IS NULL THEN NULL ELSE json_build_object('id', l.id, 'number', l.number, 'status', l.status::text) END AS lead,
      CASE WHEN s.id IS NULL THEN NULL ELSE json_build_object('id', s.id, 'status', s.status::text) END AS student,
      CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title) END AS course,
      CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch,
      CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl") END AS manager
    FROM appointments a
    LEFT JOIN clients cl ON cl.id = a."clientId"
    LEFT JOIN children ch ON ch.id = a."childId"
    LEFT JOIN leads l ON l.id = a."leadId"
    LEFT JOIN students s ON s.id = a."studentId"
    LEFT JOIN courses co ON co.id = a."courseId"
    LEFT JOIN branches b ON b.id = a."branchId"
    LEFT JOIN users u ON u.id = a."managerId"
    WHERE a.id = ${id}
  `;
  const row = rows[0];
  if (!row) return null;
  if (user && !canAccessAppointment(user, row)) throw forbidden('Занятие закреплено за другим сотрудником');
  return row;
}
function canAccessAppointment(
  user: AuthUser,
  appointment: { managerId?: unknown; branchId?: unknown },
): boolean {
  if (canViewAllRecords(user.role)) return true;
  return appointment.managerId === null || appointment.managerId === user.id;
}
async function validateLinks(sql: Sql, input: Record<string, unknown>) {
  const links: Array<[string, string, string]> = [
    ['clientId', 'clients', 'Клиент не найден'],
    ['childId', 'children', 'Ребёнок не найден'],
    ['leadId', 'leads', 'Заявка не найдена'],
    ['studentId', 'students', 'Ученик не найден'],
    ['courseId', 'courses', 'Направление не найдено'],
    ['branchId', 'branches', 'Филиал не найден'],
  ];
  for (const [field, table, message] of links) {
    const id = input[field];
    if (typeof id !== 'string' || !id) continue;
    const rows = await (sql as any).unsafe(`SELECT 1 FROM "${table}" WHERE id = $1 LIMIT 1`, [id]);
    if (!rows.length) throw validationError(message);
  }
  if (typeof input.managerId === 'string' && input.managerId) {
    const rows = await sql<{ id: string }[]>`
      SELECT id FROM users
      WHERE id = ${input.managerId} AND "isActive" = TRUE AND role IN ('ADMIN'::"Role", 'MANAGER'::"Role", 'SUPERVISOR'::"Role")
    `;
    if (!rows.length) throw validationError('Сотрудник не найден');
  }
}
async function assertNoConflict(
  sql: Sql,
  startsAt: Date,
  endsAt: Date,
  managerId: string | null,
  leadId: string | null,
  exceptId?: string,
) {
  if (managerId) {
    const rows = await sql<{ id: string; title: string; startsAt: Date }[]>`
      SELECT id, title, "startsAt" FROM appointments
      WHERE "managerId" = ${managerId}
        AND status IN ('SCHEDULED'::"AppointmentStatus", 'CONFIRMED'::"AppointmentStatus")
        AND "startsAt" < ${endsAt} AND "endsAt" > ${startsAt}
        AND (${exceptId ?? null}::text IS NULL OR id <> ${exceptId ?? ''})
      LIMIT 1
    `;
    if (rows[0]) throw conflict(`У сотрудника уже есть занятие в это время (${rows[0].title || rows[0].id}).`);
  }
  if (leadId) {
    const rows = await sql<{ id: string }[]>`
      SELECT id FROM appointments
      WHERE "leadId" = ${leadId}
        AND status IN ('SCHEDULED'::"AppointmentStatus", 'CONFIRMED'::"AppointmentStatus")
        AND "startsAt" < ${endsAt} AND "endsAt" > ${startsAt}
        AND (${exceptId ?? null}::text IS NULL OR id <> ${exceptId ?? ''})
      LIMIT 1
    `;
    if (rows[0]) throw conflict('У заявки уже есть занятие в это время.');
  }
}
async function audit(sql: unknown, type: string, appointment: Row, actorId: string, message: string, requestMeta: ReturnType<typeof meta>) {
  const executor = sql as any;
  await executor`
    INSERT INTO activities (id, type, entity, "entityId", "actorId", "leadId", "clientId", message, ip, "userAgent", "createdAt")
    VALUES (
      ${makeId()}, ${type}, 'Appointment', ${appointment.id}, ${actorId},
      ${appointment.leadId ?? null}, ${appointment.clientId ?? null}, ${message},
      ${requestMeta.ip ?? null}, ${requestMeta.userAgent ?? null}, NOW()
    )
  `;
}

export function createAppointmentRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/appointments', auth, requirePermission('schedule:read'), async (c) => {
    const query = parseQuery(listSchema, c);
    const from = query.from ?? (() => {
      const start = new Date();
      start.setUTCHours(0, 0, 0, 0);
      return start;
    })();
    const to = query.to ?? new Date(from.getTime() + 30 * 86_400_000);
    const user = c.get('authUser');
    return withSql(c.env, getWaitUntil(c), async (sql) => {
      const baseRows = await sql<Row[]>`
        SELECT a.*,
          CASE WHEN cl.id IS NULL THEN NULL ELSE json_build_object('id', cl.id, 'parentName', cl."parentName", 'phone', cl.phone) END AS client,
          CASE WHEN ch.id IS NULL THEN NULL ELSE json_build_object('id', ch.id, 'name', ch.name, 'age', ch.age) END AS child,
          CASE WHEN l.id IS NULL THEN NULL ELSE json_build_object('id', l.id, 'number', l.number, 'status', l.status::text) END AS lead,
          CASE WHEN s.id IS NULL THEN NULL ELSE json_build_object('id', s.id, 'status', s.status::text) END AS student,
          CASE WHEN co.id IS NULL THEN NULL ELSE json_build_object('id', co.id, 'title', co.title) END AS course,
          CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch,
          CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'avatarUrl', u."avatarUrl") END AS manager
        FROM appointments a
        LEFT JOIN clients cl ON cl.id = a."clientId"
        LEFT JOIN children ch ON ch.id = a."childId"
        LEFT JOIN leads l ON l.id = a."leadId"
        LEFT JOIN students s ON s.id = a."studentId"
        LEFT JOIN courses co ON co.id = a."courseId"
        LEFT JOIN branches b ON b.id = a."branchId"
        LEFT JOIN users u ON u.id = a."managerId"
        WHERE a."startsAt" >= ${from} AND a."startsAt" < ${to}
          AND (${canViewAllRecords(user.role)} OR a."managerId" IS NULL OR a."managerId" = ${user.id}
          )
          AND (${query.branchId ?? null}::text IS NULL OR a."branchId" = ${query.branchId ?? ''})
          AND (${query.courseId ?? null}::text IS NULL OR a."courseId" = ${query.courseId ?? ''})
          AND (${query.managerId ?? null}::text IS NULL OR a."managerId" = ${query.managerId ?? ''})
          AND (${query.status ?? null}::text IS NULL OR a.status::text = ${query.status ?? ''})
          AND (${query.type ?? null}::text IS NULL OR a.type::text = ${query.type ?? ''})
        ORDER BY a."startsAt" ASC
        LIMIT 1000
      `;
      return c.json({ from, to, items: baseRows });
    });
  });

  routes.get('/appointments/:id', auth, requirePermission('schedule:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const appointment = await getAppointment(sql, c.req.param('id'), c.get('authUser'));
      if (!appointment) throw notFound('Занятие не найдено');
      const children = appointment.client && typeof appointment.client === 'object'
        ? await sql<Row[]>`SELECT id, name, age FROM children WHERE "clientId" = ${String((appointment.client as Record<string, unknown>).id)} ORDER BY "createdAt"`
        : [];
      if (appointment.client && typeof appointment.client === 'object') {
        (appointment.client as Record<string, unknown>).children = children;
      }
      return c.json(appointment);
    }),
  );

  routes.post('/appointments', auth, requirePermission('schedule:write'), async (c) => {
    const body = parseBody(createSchema, await c.req.json().catch(() => null), 'занятие');
    const user = c.get('authUser');
    const managerId = body.managerId === undefined
      ? user.role === 'MANAGER' ? user.id : null
      : body.managerId;
    const appointment = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await validateLinks(sql, body);
      await assertNoConflict(sql, body.startsAt, body.endsAt, managerId, body.leadId ?? null);
      return sql.begin(async (tx) => {
        const rows = await tx<Row[]>`
          INSERT INTO appointments (
            id, title, type, status, "clientId", "childId", "leadId", "studentId",
            "courseId", "branchId", "managerId", "startsAt", "endsAt", notes, "createdAt", "updatedAt"
          ) VALUES (
            ${makeId()}, ${body.title}, ${body.type}::"AppointmentType", ${body.status}::"AppointmentStatus",
            ${body.clientId ?? null}, ${body.childId ?? null}, ${body.leadId ?? null}, ${body.studentId ?? null},
            ${body.courseId ?? null}, ${body.branchId ?? null}, ${managerId},
            ${body.startsAt}, ${body.endsAt}, ${body.notes}, NOW(), NOW()
          ) RETURNING *
        `;
        const created = rows[0];
        if (!created) throw new Error('Appointment insert returned no row');
        if (body.type === 'TRIAL' && body.leadId) {
          await tx`
            UPDATE leads SET status = 'TRIAL_BOOKED'::"LeadStatus", "nextActionAt" = ${body.startsAt}, "updatedAt" = NOW()
            WHERE id = ${body.leadId} AND status IN ('NEW'::"LeadStatus", 'FIRST_CONTACT'::"LeadStatus", 'CONSULTATION'::"LeadStatus")
          `;
        }
        await audit(tx, 'APPOINTMENT_CREATED', created, user.id, `Создано занятие: ${body.title || body.startsAt.toISOString()}`, meta(c));
        return getAppointment(tx as unknown as Sql, created.id);
      });
    });
    return c.json(appointment, 201);
  });

  routes.patch('/appointments/:id', auth, requirePermission('schedule:write'), async (c) => {
    const body = parseBody(updateSchema, await c.req.json().catch(() => null), 'занятие');
    const user = c.get('authUser');
    const id = c.req.param('id');
    const appointment = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const currentRows = await sql<Row[]>`SELECT * FROM appointments WHERE id = ${id}`;
      const current = currentRows[0];
      if (!current) throw notFound('Занятие не найдено');
      if (!canAccessAppointment(user, current)) throw forbidden('Занятие закреплено за другим сотрудником');
      await validateLinks(sql, body);
      if (body.startsAt && body.endsAt) {
        await assertNoConflict(sql, body.startsAt, body.endsAt, String(current.managerId ?? '') || null, String(current.leadId ?? '') || null, id);
      }
      const fields = Object.entries(body).filter(([, value]) => value !== undefined);
      if (!fields.length) throw validationError('Нет полей для обновления');
      const enums = new Set(['type', 'status']);
      const assignments = fields.map(([key], i) => `"${key}" = $${i + 1}${enums.has(key) ? `::"${key === 'type' ? 'AppointmentType' : 'AppointmentStatus'}"` : ''}`);
      const rows = (await (sql as any).unsafe(
        `UPDATE appointments SET ${assignments.join(', ')}, "updatedAt" = NOW() WHERE id = $${fields.length + 1} RETURNING *`,
        [...fields.map(([, value]) => value), id],
      )) as Row[];
      const updated = rows[0];
      if (!updated) throw notFound('Занятие не найдено');
      await audit(sql, 'APPOINTMENT_UPDATED', updated, user.id, `Обновлено занятие: ${body.title ?? current.title ?? id}`, meta(c));
      return getAppointment(sql, id);
    });
    return c.json(appointment);
  });

  routes.patch('/appointments/:id/status', auth, requirePermission('schedule:write'), async (c) => {
    const body = parseBody(statusSchema, await c.req.json().catch(() => null), 'статус занятия');
    const user = c.get('authUser');
    const id = c.req.param('id');
    const appointment = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const currentRows = await tx<Row[]>`SELECT * FROM appointments WHERE id = ${id} FOR UPDATE`;
        const current = currentRows[0];
        if (!current) throw notFound('Занятие не найдено');
        if (!canAccessAppointment(user, current)) throw forbidden('Занятие закреплено за другим сотрудником');
        const rows = await tx<Row[]>`
          UPDATE appointments SET status = ${body.status}::"AppointmentStatus",
            notes = CASE WHEN ${body.note !== undefined} THEN ${body.note ?? null} ELSE notes END,
            "updatedAt" = NOW()
          WHERE id = ${id} RETURNING *
        `;
        const updated = rows[0];
        if (!updated) throw notFound('Занятие не найдено');
        if (body.status === 'COMPLETED' && current.type === 'TRIAL' && current.leadId) {
          await tx`
            UPDATE leads SET status = 'TRIAL_COMPLETED'::"LeadStatus", "updatedAt" = NOW()
            WHERE id = ${String(current.leadId)} AND status IN ('TRIAL_BOOKED'::"LeadStatus", 'CONSULTATION'::"LeadStatus")
          `;
        }
        await audit(tx, 'APPOINTMENT_STATUS_CHANGED', updated, user.id, `Статус занятия: ${body.status}`, meta(c));
        return getAppointment(tx as unknown as Sql, id);
      }),
    );
    return c.json(appointment);
  });

  routes.delete('/appointments/:id', auth, requirePermission('schedule:write'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const rows = await tx<Row[]>`DELETE FROM appointments WHERE id = ${c.req.param('id')} RETURNING *`;
        const appointment = rows[0];
        if (!appointment) throw notFound('Занятие не найдено');
        if (!canAccessAppointment(c.get('authUser'), appointment)) {
          throw forbidden('Занятие закреплено за другим сотрудником');
        }
        await audit(tx, 'APPOINTMENT_DELETED', appointment, c.get('authUser').id, 'Занятие удалено', meta(c));
        return c.json({ ok: true });
      }),
    ),
  );

  return routes;
}
