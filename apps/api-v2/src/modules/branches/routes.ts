import { branchSchema, slugify } from '@kadamedu/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { conflict, notFound, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

type BranchRow = {
  id: string;
  name: string;
  slug: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  whatsapp: string;
  workHours: string;
  mapEmbedUrl: string | null;
  routeUrl: string | null;
  lat: number | null;
  lng: number | null;
  photos: string[];
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
};

type BranchInput = z.infer<typeof branchSchema>;
const patchSchema = branchSchema.partial();

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

async function audit(
  executor: unknown,
  input: { type: string; id: string; actorId: string; message: string; ip?: string; userAgent?: string },
) {
  const tx = executor as Sql;
  await tx`
    INSERT INTO activities (id, type, entity, "entityId", "actorId", message, ip, "userAgent", "createdAt")
    VALUES (
      ${makeId()}, ${input.type}, 'Branch', ${input.id}, ${input.actorId},
      ${input.message}, ${input.ip ?? null}, ${input.userAgent?.slice(0, 500) ?? null}, NOW()
    )
  `;
}

async function createBranch(
  sql: Sql,
  data: BranchInput,
  actorId: string,
  meta: { ip?: string; userAgent?: string },
): Promise<BranchRow> {
  const slug = data.slug ?? slugify(data.name);
  if (!slug) throw validationError('Не удалось сформировать адрес филиала');
  const id = makeId();
  try {
    return await sql.begin(async (tx) => {
      const rows = await tx<BranchRow[]>`
        INSERT INTO branches (
          id, name, slug, city, address, phone, email, whatsapp, "workHours",
          "mapEmbedUrl", "routeUrl", lat, lng, photos, "isActive", "sortOrder",
          "createdAt", "updatedAt"
        ) VALUES (
          ${id}, ${data.name}, ${slug}, ${data.city}, ${data.address}, ${data.phone},
          ${data.email}, ${data.whatsapp}, ${data.workHours}, ${data.mapEmbedUrl ?? null},
          ${data.routeUrl ?? null}, ${data.lat ?? null}, ${data.lng ?? null},
          ${tx.array(data.photos)}, ${data.isActive}, ${data.sortOrder}, NOW(), NOW()
        )
        RETURNING *
      `;
      const branch = rows[0];
      if (!branch) throw new Error('Branch insert returned no row');
      await audit(tx, {
        type: 'BRANCH_CREATED',
        id,
        actorId,
        message: `Создан филиал ${branch.name}`,
        ...meta,
      });
      return branch;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('Филиал с таким адресом уже существует');
    throw error;
  }
}

async function updateBranch(
  sql: Sql,
  id: string,
  data: Partial<BranchInput>,
  actorId: string,
  meta: { ip?: string; userAgent?: string },
): Promise<BranchRow> {
  const columns: Array<[keyof BranchInput, string]> = [
    ['name', 'name'],
    ['slug', 'slug'],
    ['city', 'city'],
    ['address', 'address'],
    ['phone', 'phone'],
    ['email', 'email'],
    ['whatsapp', 'whatsapp'],
    ['workHours', 'workHours'],
    ['mapEmbedUrl', 'mapEmbedUrl'],
    ['routeUrl', 'routeUrl'],
    ['lat', 'lat'],
    ['lng', 'lng'],
    ['photos', 'photos'],
    ['isActive', 'isActive'],
    ['sortOrder', 'sortOrder'],
  ];
  if (!columns.some(([key]) => data[key] !== undefined)) {
    throw validationError('Нет полей для обновления');
  }

  try {
    return await sql.begin(async (tx) => {
      const rows = await tx<BranchRow[]>`
        UPDATE branches
        SET
          name = CASE WHEN ${data.name !== undefined} THEN ${data.name ?? null} ELSE name END,
          slug = CASE WHEN ${data.slug !== undefined} THEN ${data.slug ?? null} ELSE slug END,
          city = CASE WHEN ${data.city !== undefined} THEN ${data.city ?? null} ELSE city END,
          address = CASE WHEN ${data.address !== undefined} THEN ${data.address ?? null} ELSE address END,
          phone = CASE WHEN ${data.phone !== undefined} THEN ${data.phone ?? null} ELSE phone END,
          email = CASE WHEN ${data.email !== undefined} THEN ${data.email ?? null} ELSE email END,
          whatsapp = CASE WHEN ${data.whatsapp !== undefined} THEN ${data.whatsapp ?? null} ELSE whatsapp END,
          "workHours" = CASE WHEN ${data.workHours !== undefined} THEN ${data.workHours ?? null} ELSE "workHours" END,
          "mapEmbedUrl" = CASE WHEN ${data.mapEmbedUrl !== undefined} THEN ${data.mapEmbedUrl ?? null} ELSE "mapEmbedUrl" END,
          "routeUrl" = CASE WHEN ${data.routeUrl !== undefined} THEN ${data.routeUrl ?? null} ELSE "routeUrl" END,
          lat = CASE WHEN ${data.lat !== undefined} THEN ${data.lat ?? null} ELSE lat END,
          lng = CASE WHEN ${data.lng !== undefined} THEN ${data.lng ?? null} ELSE lng END,
          photos = CASE WHEN ${data.photos !== undefined} THEN ${tx.array(data.photos ?? [])} ELSE photos END,
          "isActive" = CASE WHEN ${data.isActive !== undefined} THEN ${data.isActive ?? null} ELSE "isActive" END,
          "sortOrder" = CASE WHEN ${data.sortOrder !== undefined} THEN ${data.sortOrder ?? null} ELSE "sortOrder" END,
          "updatedAt" = NOW()
        WHERE id = ${id}
        RETURNING *
      `;
      const branch = rows[0];
      if (!branch) throw notFound('Филиал не найден');
      await audit(tx, {
        type: 'BRANCH_UPDATED',
        id,
        actorId,
        message: `Обновлён филиал ${branch.name}`,
        ...meta,
      });
      return branch;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('Филиал с таким адресом уже существует');
    throw error;
  }
}

async function deleteBranch(
  sql: Sql,
  id: string,
  actorId: string,
  meta: { ip?: string; userAgent?: string },
): Promise<{ ok: true }> {
  return sql.begin(async (tx) => {
    const branches = await tx<BranchRow[]>`SELECT * FROM branches WHERE id = ${id} FOR UPDATE`;
    const branch = branches[0];
    if (!branch) throw notFound('Филиал не найден');

    const counts = await tx<{
      clients: number;
      leads: number;
      students: number;
      users: number;
      appointments: number;
    }[]>`
      SELECT
        (SELECT count(*)::int FROM clients WHERE "branchId" = ${id}) AS clients,
        (SELECT count(*)::int FROM leads WHERE "branchId" = ${id}) AS leads,
        (SELECT count(*)::int FROM students WHERE "branchId" = ${id}) AS students,
        (SELECT count(*)::int FROM users WHERE "branchId" = ${id}) AS users,
        (SELECT count(*)::int FROM appointments WHERE "branchId" = ${id}) AS appointments
    `;
    const relationCounts = counts[0];
    if (
      relationCounts &&
      Object.values(relationCounts).some((count) => count > 0)
    ) {
      throw validationError('Филиал содержит связанные записи. Отключите его вместо удаления.');
    }

    await tx`DELETE FROM branches WHERE id = ${id}`;
    await audit(tx, {
      type: 'BRANCH_DELETED',
      id,
      actorId,
      message: `Удалён филиал ${branch.name}`,
      ...meta,
    });
    return { ok: true };
  });
}

export function createBranchRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

routes.get(
  '/branches',
  auth,
  requirePermission('branches:read'),
  async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<BranchRow[]>`
        SELECT
          b.*,
          json_build_object(
            'clients', (SELECT count(*)::int FROM clients WHERE "branchId" = b.id),
            'leads', (SELECT count(*)::int FROM leads WHERE "branchId" = b.id),
            'students', (SELECT count(*)::int FROM students WHERE "branchId" = b.id),
            'users', (SELECT count(*)::int FROM users WHERE "branchId" = b.id)
          ) AS "_count"
        FROM branches b
        ORDER BY b."sortOrder" ASC, b.name ASC
      `;
      return c.json(rows);
    }),
);

routes.post(
  '/branches',
  auth,
  requirePermission('branches:write'),
  async (c) => {
    const parsed = branchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw validationError('Некорректные данные филиала', parsed.error.flatten());
    const actor = c.get('authUser');
    const meta = {
      ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
      userAgent: c.req.header('user-agent'),
    };
    const branch = await withSql(c.env, getWaitUntil(c), (sql) =>
      createBranch(sql, parsed.data, actor.id, meta),
    );
    return c.json(branch, 201);
  },
);

routes.patch(
  '/branches/:id',
  auth,
  requirePermission('branches:write'),
  async (c) => {
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw validationError('Некорректные данные филиала', parsed.error.flatten());
    const actor = c.get('authUser');
    const meta = {
      ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
      userAgent: c.req.header('user-agent'),
    };
    const branch = await withSql(c.env, getWaitUntil(c), (sql) =>
      updateBranch(sql, c.req.param('id'), parsed.data, actor.id, meta),
    );
    return c.json(branch);
  },
);

routes.delete(
  '/branches/:id',
  auth,
  requirePermission('branches:write'),
  async (c) => {
    const actor = c.get('authUser');
    const meta = {
      ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
      userAgent: c.req.header('user-agent'),
    };
    const result = await withSql(c.env, getWaitUntil(c), (sql) =>
      deleteBranch(sql, c.req.param('id'), actor.id, meta),
    );
    return c.json(result);
  },
);

  return routes;
}
