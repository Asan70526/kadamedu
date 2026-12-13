import { automationRuleSchema } from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { notFound, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

type AutomationRuleRow = Record<string, unknown> & {
  id: string;
  key: string;
  name: string;
};

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function requestMeta(c: Context<AppEnv>) {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  return {
    ip: c.req.header('cf-connecting-ip') ?? forwarded,
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}

async function writeAudit(
  sql: Sql,
  input: { id: string; actorId: string; name: string; ip?: string; userAgent?: string },
): Promise<void> {
  try {
    await sql`
      INSERT INTO activities (
        id, type, entity, "entityId", "actorId", message, ip, "userAgent", "createdAt"
      ) VALUES (
        ${makeId()}, 'AUTOMATION_RULE_UPDATED', 'AutomationRule', ${input.id},
        ${input.actorId}, ${`${input.name}: всегда включено`}, ${input.ip ?? null},
        ${input.userAgent ?? null}, NOW()
      )
    `;
  } catch {
    // As in the Nest service, an audit failure must not fail the update.
  }
}

export function createAutomationRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  const list = (c: Context<AppEnv>) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<AutomationRuleRow[]>`
        SELECT * FROM automation_rules ORDER BY "createdAt" ASC
      `;
      return c.json(rows.map((row) => ({ ...row, isEnabled: true })));
    });

  routes.get('/automation', auth, requirePermission('automation:read'), list);
  routes.get('/automation/rules', auth, requirePermission('automation:read'), list);

  routes.patch(
    '/automation/rules/:key',
    auth,
    requirePermission('automation:write'),
    async (c) => {
      const parsed = automationRuleSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        throw validationError('Некорректные данные сценария', parsed.error.flatten());
      }

      const { key } = c.req.param();
      const actor = c.get('authUser');
      const metadata = requestMeta(c);

      const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
        const existing = await sql<AutomationRuleRow[]>`
          SELECT * FROM automation_rules WHERE key = ${key}
        `;
        if (!existing[0]) throw notFound('Сценарий не найден');

        const config = parsed.data.config;
        const rows = await sql<AutomationRuleRow[]>`
          UPDATE automation_rules
          SET
            "isEnabled" = TRUE,
            config = CASE
              WHEN ${config !== undefined} THEN ${JSON.stringify(config ?? null)}::jsonb
              ELSE config
            END,
            "updatedAt" = NOW()
          WHERE key = ${key}
          RETURNING *
        `;
        const rule = rows[0];
        if (!rule) throw notFound('Сценарий не найден');

        await writeAudit(sql, {
          id: rule.id,
          actorId: actor.id,
          name: rule.name,
          ...metadata,
        });
        return rule;
      });

      return c.json(updated);
    },
  );

  return routes;
}
