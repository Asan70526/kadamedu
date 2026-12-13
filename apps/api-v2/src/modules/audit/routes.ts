import { Hono } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql } from '../../db/client';
import type { AppEnv } from '../../env';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

type AuditRow = Record<string, unknown> & { id: string };

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  entity: z.string().trim().max(60).optional(),
  type: z.string().trim().max(80).optional(),
  actorId: z.string().trim().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export function createAuditRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/audit', auth, requirePermission('audit:read'), async (c) => {
    const parsed = auditQuerySchema.safeParse(Object.fromEntries(new URL(c.req.url).searchParams));
    if (!parsed.success) {
      throw validationError('Некорректные параметры аудита', parsed.error.flatten());
    }

    const query = parsed.data;
    const offset = (query.page - 1) * query.pageSize;
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const [items, totals] = await Promise.all([
        sql<AuditRow[]>`
          SELECT
            a.*,
            CASE
              WHEN u.id IS NULL THEN NULL
              ELSE json_build_object('id', u.id, 'name', u.name, 'role', u.role::text)
            END AS actor
          FROM activities a
          LEFT JOIN users u ON u.id = a."actorId"
          WHERE (${query.entity ?? null}::text IS NULL OR a.entity = ${query.entity ?? ''})
            AND (${query.type ?? null}::text IS NULL OR a.type = ${query.type ?? ''})
            AND (${query.actorId ?? null}::text IS NULL OR a."actorId" = ${query.actorId ?? ''})
            AND (${query.from ?? null}::timestamptz IS NULL OR a."createdAt" >= ${query.from ?? null})
            AND (${query.to ?? null}::timestamptz IS NULL OR a."createdAt" <= ${query.to ?? null})
          ORDER BY a."createdAt" DESC
          LIMIT ${query.pageSize} OFFSET ${offset}
        `,
        sql<{ total: number }[]>`
          SELECT count(*)::int AS total
          FROM activities a
          WHERE (${query.entity ?? null}::text IS NULL OR a.entity = ${query.entity ?? ''})
            AND (${query.type ?? null}::text IS NULL OR a.type = ${query.type ?? ''})
            AND (${query.actorId ?? null}::text IS NULL OR a."actorId" = ${query.actorId ?? ''})
            AND (${query.from ?? null}::timestamptz IS NULL OR a."createdAt" >= ${query.from ?? null})
            AND (${query.to ?? null}::timestamptz IS NULL OR a."createdAt" <= ${query.to ?? null})
        `,
      ]);
      return { items, total: totals[0]?.total ?? 0 };
    });

    return c.json({
      items: result.items,
      total: result.total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(result.total / query.pageSize)),
    });
  });

  return routes;
}
