import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import type { AuthUser } from '../../auth/types';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { notFound, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

type Row = Record<string, unknown> & { id: string };

const channelUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
});

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function requestMeta(c: Context<AppEnv>) {
  return {
    ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}

function parseUpdate(value: unknown): z.infer<typeof channelUpdateSchema> {
  const parsed = channelUpdateSchema.safeParse(value);
  if (!parsed.success) {
    throw validationError('Некорректные данные канала', parsed.error.flatten());
  }
  if (Object.keys(parsed.data).length === 0) {
    throw validationError('Нет полей для обновления');
  }
  return parsed.data;
}

async function writeAudit(
  sql: Sql,
  channel: Row,
  actor: AuthUser,
  meta: ReturnType<typeof requestMeta>,
) {
  await sql`
    INSERT INTO activities (
      id, type, entity, "entityId", "actorId", message, ip, "userAgent", "createdAt"
    ) VALUES (
      ${makeId()}, 'CHANNEL_UPDATED', 'Channel', ${channel.id}, ${actor.id},
      ${`Обновлён канал ${String(channel.name)}`}, ${meta.ip ?? null},
      ${meta.userAgent ?? null}, NOW()
    )
  `;
}

export function createChannelRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/channels', auth, requirePermission('conversations:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT
          ch.id, ch.type::text AS type, ch.name, ch.status::text AS status,
          ch."statusMessage", ch."accountLabel", ch.provider, ch."externalChannelId",
          ch."connectedByUserId", ch."isActive", ch."createdAt", ch."updatedAt",
          json_build_object(
            'conversations', (SELECT count(*)::int FROM conversations co WHERE co."channelId" = ch.id),
            'messages', (SELECT count(*)::int FROM messages m WHERE m."channelId" = ch.id)
          ) AS "_count"
        FROM channels ch
        ORDER BY ch."isActive" DESC, ch."createdAt" ASC
      `;
      return c.json(rows);
    }),
  );

  routes.get('/channels/status', auth, requirePermission('integrations:manage'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const channels = await sql<Row[]>`
        SELECT
          id, type::text AS type, name, status::text AS status, "statusMessage",
          "accountLabel", provider, "externalChannelId", "isActive"
        FROM channels
      `;
      const types = ['WHATSAPP', 'TELEGRAM', 'INSTAGRAM'] as const;
      const byType = types.map((type) => {
        const rows = channels.filter((channel) => channel.type === type);
        const native = rows.find((channel) =>
          ['baileys', 'gramjs', 'meta', 'ig-bridge'].includes(String(channel.provider)),
        );
        return {
          type,
          configured: Boolean(
            native && ['CONNECTED', 'CONNECTING'].includes(String(native.status)),
          ),
          provider: native?.provider ?? null,
          accountLabel: native?.accountLabel ?? null,
          keyHint: null,
          total: rows.length,
          connected: rows.filter((channel) => channel.status === 'CONNECTED').length,
          channels: rows,
        };
      });

      return c.json({
        configured: byType.some((row) => row.configured),
        byType,
        channelList: channels,
        channels: {
          total: channels.length,
          connected: channels.filter((channel) => channel.status === 'CONNECTED').length,
          error: channels.filter((channel) => channel.status === 'ERROR').length,
        },
        notice: 'Подключение через QR/OAuth: /api/v1/messaging/* (Green-API и Wazzup отключены).',
      });
    }),
  );

  routes.patch('/channels/:id', auth, requirePermission('integrations:manage'), async (c) => {
    const body = parseUpdate(await c.req.json().catch(() => null));
    const actor = c.get('authUser');
    const id = c.req.param('id');

    const channel = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const current = await sql<{ id: string }[]>`
        SELECT id FROM channels WHERE id = ${id}
      `;
      if (!current[0]) throw notFound('Канал не найден');

      const rows = await sql<Row[]>`
        UPDATE channels
        SET
          name = CASE WHEN ${body.name !== undefined} THEN ${body.name ?? null} ELSE name END,
          "isActive" = CASE WHEN ${body.isActive !== undefined} THEN ${body.isActive ?? null} ELSE "isActive" END,
          "updatedAt" = NOW()
        WHERE id = ${id}
        RETURNING
          id, type::text AS type, name, status::text AS status, "statusMessage",
          "accountLabel", provider, "externalChannelId", "connectedByUserId",
          "isActive", "createdAt", "updatedAt"
      `;
      const updated = rows[0];
      if (!updated) throw notFound('Канал не найден');
      await writeAudit(sql, updated, actor, requestMeta(c));
      return updated;
    });

    return c.json(channel);
  });

  return routes;
}
