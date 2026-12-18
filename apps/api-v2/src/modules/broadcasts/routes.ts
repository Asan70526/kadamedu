import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { forbidden, notFound, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import {
  nextRecurringRun,
  normalizePhone,
  onceAt,
  parseRecipientLines,
  renderTemplate,
  type CampaignKind,
} from './core';
import {
  cancelCampaign,
  loadBroadcastSettings,
  pauseCampaign,
  publishBroadcastUpdate,
  removeRecipient,
  resumeCampaign,
  runBroadcasts,
  writeReminder,
} from './service';

type Row = Record<string, any> & { id: string };

function makeId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function parseBody<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(`Некорректные данные: ${label}`, result.error.flatten());
  return result.data;
}

/** Create / launch / cancel campaigns, edit groups and limits — administrators only. */
function assertAdmin(c: Context<AppEnv>) {
  if (c.get('authUser')?.role !== 'ADMIN') throw forbidden('Только администратор может это делать');
}

/** «Оплата получена», «выполнено вручную» — administrators and managers. */
function assertStaff(c: Context<AppEnv>) {
  const role = c.get('authUser')?.role;
  if (role !== 'ADMIN' && role !== 'MANAGER' && role !== 'SUPERVISOR') throw forbidden();
}

const recipientInput = z.object({
  phone: z.string().trim().min(5).max(40),
  parentName: z.string().trim().max(120).nullable().optional(),
  childName: z.string().trim().max(200).nullable().optional(),
  amount: z.coerce.number().int().min(0).max(10_000_000).nullable().optional(),
  date: z.string().trim().max(20).nullable().optional(),
  clientId: z.string().trim().max(40).nullable().optional(),
});
type RecipientInput = z.infer<typeof recipientInput>;

const monthKey = z.string().trim().regex(/^\d{4}-\d{2}$/, 'Месяц в формате ГГГГ-ММ');
const dateKey = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');

const campaignSchema = z.object({
  kind: z.enum(['BROADCAST', 'PAYMENT', 'OQU']),
  name: z.string().trim().min(1).max(160),
  template: z.string().trim().max(4000).optional().default(''),
  amount: z.coerce.number().int().min(0).max(10_000_000).nullable().optional(),
  dueDate: dateKey.nullable().optional(),
  month: monthKey.nullable().optional(),
  link: z.string().trim().max(500).nullable().optional(),
  schedule: z.enum(['NOW', 'ONCE', 'MONTHLY', 'WEEKLY']).default('NOW'),
  scheduleDate: dateKey.nullable().optional(),
  scheduleTime: z.string().trim().regex(/^\d{1,2}:\d{2}$/).nullable().optional(),
  scheduleDay: z.coerce.number().int().min(1).max(31).nullable().optional(),
  reminderIntervalHours: z.coerce.number().int().min(12).max(24 * 14).nullable().optional(),
  maxReminders: z.coerce.number().int().min(0).max(3).nullable().optional(),
  recipients: z.array(recipientInput).min(1).max(2000),
  saveAsGroup: z.string().trim().max(120).nullable().optional(),
  sourceCampaignId: z.string().trim().max(40).nullable().optional(),
});

const groupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  members: z.array(recipientInput).max(2000),
});

const settingsSchema = z.object({
  dailyLimit: z.coerce.number().int().min(1).max(1000),
  windowStartHour: z.coerce.number().int().min(0).max(23),
  windowEndHour: z.coerce.number().int().min(1).max(24),
  minDelaySeconds: z.coerce.number().int().min(5).max(600),
  maxDelaySeconds: z.coerce.number().int().min(5).max(1800),
  reminderIntervalHours: z.coerce.number().int().min(12).max(24 * 14),
  maxReminders: z.coerce.number().int().min(0).max(3),
});

/** Normalise and de-duplicate recipients sent by the CRM. */
function cleanRecipients(input: RecipientInput[]) {
  const seen = new Set<string>();
  const valid: Array<RecipientInput & { phone: string }> = [];
  let invalid = 0;
  for (const item of input) {
    const phone = normalizePhone(item.phone);
    if (!phone) {
      invalid += 1;
      continue;
    }
    if (seen.has(phone)) continue;
    seen.add(phone);
    valid.push({ ...item, phone });
  }
  return { valid, invalid };
}

const STATUS_COUNTS_SQL = `
  COALESCE((
    SELECT json_object_agg(s.status, s.n) FROM (
      SELECT status, count(*)::int AS n FROM broadcast_recipients WHERE "campaignId" = bc.id GROUP BY status
    ) s
  ), '{}'::json) AS counts
`;

export function createBroadcastRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);
  const read = requirePermission('conversations:read');

  // --- settings (number protection) ------------------------------------------------------------

  routes.get('/broadcasts/settings', auth, read, async (c) => {
    const settings = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const loaded = await loadBroadcastSettings(sql);
      const today = await sql<{ count: number }[]>`
        SELECT count(*)::int AS count FROM messages
        WHERE "broadcastRecipientId" IS NOT NULL
          AND "createdAt" >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Almaty') AT TIME ZONE 'Asia/Almaty'
          AND NOT (status = 'FAILED'::"MessageStatus" AND error IN ('stale', 'cancelled'))
      `;
      return { ...loaded, sentToday: today[0]?.count ?? 0 };
    });
    return c.json(settings);
  });

  routes.put('/broadcasts/settings', auth, read, async (c) => {
    assertAdmin(c);
    const body = parseBody(settingsSchema, await c.req.json().catch(() => null), 'настройки');
    if (body.windowEndHour <= body.windowStartHour) throw validationError('Конец окна должен быть позже начала');
    if (body.maxDelaySeconds < body.minDelaySeconds) throw validationError('Максимальная пауза меньше минимальной');
    const saved = await withSql(c.env, getWaitUntil(c), async (sql) => {
      await sql`
        UPDATE broadcast_settings SET
          "dailyLimit" = ${body.dailyLimit}, "windowStartHour" = ${body.windowStartHour},
          "windowEndHour" = ${body.windowEndHour}, "minDelaySeconds" = ${body.minDelaySeconds},
          "maxDelaySeconds" = ${body.maxDelaySeconds}, "reminderIntervalHours" = ${body.reminderIntervalHours},
          "maxReminders" = ${body.maxReminders}, "updatedAt" = NOW()
        WHERE id = 'singleton'
      `;
      return loadBroadcastSettings(sql);
    });
    return c.json(saved);
  });

  /** After «WhatsApp errors in a row»: the admin checked the phone and continues. */
  routes.post('/broadcasts/settings/resume', auth, read, async (c) => {
    assertAdmin(c);
    await withSql(c.env, getWaitUntil(c), (sql) => sql`
      UPDATE broadcast_settings SET "haltedAt" = NULL, "haltReason" = NULL, "consecutiveErrors" = 0,
        "updatedAt" = NOW()
      WHERE id = 'singleton'
    `);
    await publishBroadcastUpdate(c.env, { resumed: true });
    return c.json({ ok: true });
  });

  // --- recipients helpers ----------------------------------------------------------------------

  /** Pasted list → +7XXXXXXXXXX, duplicates removed, wrong lines shown; known clients filled in. */
  routes.post('/broadcasts/parse', auth, read, async (c) => {
    const body = parseBody(z.object({ text: z.string().max(200_000) }), await c.req.json().catch(() => null), 'список');
    const parsed = parseRecipientLines(body.text);
    const enriched = await withSql(c.env, getWaitUntil(c), async (sql) => {
      if (!parsed.valid.length) return [];
      const digits = parsed.valid.map((item) => item.phone.slice(1));
      const clients = await sql<Row[]>`
        SELECT id, "phoneNormalized", "parentName", "childName", "monthlyFee", "broadcastOptOut"
        FROM clients WHERE "phoneNormalized" IN ${sql(digits)}
      `;
      const byPhone = new Map(clients.map((row) => [String(row.phoneNormalized), row]));
      return parsed.valid.map((item) => {
        const client = byPhone.get(item.phone.slice(1));
        const clientName = client?.parentName && !/^\+?\d/.test(String(client.parentName)) ? String(client.parentName) : null;
        return {
          ...item,
          parentName: item.parentName ?? clientName,
          childName: item.childName ?? (client?.childName ? String(client.childName) : null),
          amount: item.amount ?? (client?.monthlyFee ? Number(client.monthlyFee) : null),
          clientId: client?.id ?? null,
          optOut: Boolean(client?.broadcastOptOut),
        };
      });
    });
    return c.json({ valid: enriched, invalid: parsed.invalid, duplicates: parsed.duplicates });
  });

  /** Clients picker («выбрать клиентов из базы CRM»). */
  routes.get('/broadcasts/clients', auth, read, async (c) => {
    const search = (c.req.query('search') ?? '').trim().slice(0, 100);
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql<Row[]>`
      SELECT id, "parentName", phone, "phoneNormalized", "childName", direction, "monthlyFee",
        language::text AS language, "broadcastOptOut"
      FROM clients
      WHERE "phoneNormalized" ~ '^7[0-9]{10}$'
        AND (${search} = '' OR "parentName" ILIKE ${`%${search}%`} OR phone ILIKE ${`%${search}%`}
          OR "childName" ILIKE ${`%${search}%`} OR direction ILIKE ${`%${search}%`})
      ORDER BY "lastContactAt" DESC NULLS LAST, "createdAt" DESC
      LIMIT 200
    `);
    return c.json({ items: rows });
  });

  // --- groups ----------------------------------------------------------------------------------

  routes.get('/broadcasts/groups', auth, read, async (c) => {
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql<Row[]>`
      SELECT g.id, g.name, g."updatedAt",
        (SELECT count(*)::int FROM broadcast_group_members m WHERE m."groupId" = g.id) AS "memberCount"
      FROM broadcast_groups g ORDER BY g.name ASC
    `);
    return c.json({ items: rows });
  });

  routes.get('/broadcasts/groups/:id', auth, read, async (c) => {
    const id = c.req.param('id');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const groups = await sql<Row[]>`SELECT id, name, "updatedAt" FROM broadcast_groups WHERE id = ${id}`;
      if (!groups[0]) throw notFound('Группа не найдена');
      const members = await sql<Row[]>`
        SELECT m.id, m.phone, COALESCE(m."parentName", cl."parentName") AS "parentName",
          COALESCE(m."childName", cl."childName") AS "childName", COALESCE(m.amount, cl."monthlyFee") AS amount,
          m."clientId", COALESCE(cl."broadcastOptOut", FALSE) AS "optOut"
        FROM broadcast_group_members m
        LEFT JOIN clients cl ON cl."phoneNormalized" = substr(m.phone, 2)
        WHERE m."groupId" = ${id}
        ORDER BY m."createdAt" ASC
      `;
      return { ...groups[0], members };
    });
    return c.json(result);
  });

  const saveGroup = async (sql: Sql, groupId: string, name: string, members: RecipientInput[], userId: string) => {
    const { valid } = cleanRecipients(members);
    await sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      await t`
        INSERT INTO broadcast_groups (id, name, "createdById", "createdAt", "updatedAt")
        VALUES (${groupId}, ${name}, ${userId}, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, "updatedAt" = NOW()
      `;
      await t`DELETE FROM broadcast_group_members WHERE "groupId" = ${groupId}`;
      for (const member of valid) {
        await t`
          INSERT INTO broadcast_group_members (id, "groupId", phone, "parentName", "childName", amount, "clientId", "createdAt")
          VALUES (
            ${makeId()}, ${groupId}, ${member.phone}, ${member.parentName ?? null}, ${member.childName ?? null},
            ${member.amount ?? null},
            (SELECT id FROM clients WHERE "phoneNormalized" = ${member.phone.slice(1)}), NOW()
          )
          ON CONFLICT ("groupId", phone) DO NOTHING
        `;
      }
    });
    return valid.length;
  };

  routes.post('/broadcasts/groups', auth, read, async (c) => {
    assertAdmin(c);
    const body = parseBody(groupSchema, await c.req.json().catch(() => null), 'группа');
    const id = makeId();
    const count = await withSql(c.env, getWaitUntil(c), (sql) =>
      saveGroup(sql, id, body.name, body.members, c.get('authUser').id));
    return c.json({ id, name: body.name, memberCount: count }, 201);
  });

  routes.put('/broadcasts/groups/:id', auth, read, async (c) => {
    assertAdmin(c);
    const id = c.req.param('id');
    const body = parseBody(groupSchema, await c.req.json().catch(() => null), 'группа');
    const count = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const exists = await sql<{ id: string }[]>`SELECT id FROM broadcast_groups WHERE id = ${id}`;
      if (!exists[0]) throw notFound('Группа не найдена');
      return saveGroup(sql, id, body.name, body.members, c.get('authUser').id);
    });
    return c.json({ id, name: body.name, memberCount: count });
  });

  routes.delete('/broadcasts/groups/:id', auth, read, async (c) => {
    assertAdmin(c);
    const id = c.req.param('id');
    await withSql(c.env, getWaitUntil(c), (sql) => sql`DELETE FROM broadcast_groups WHERE id = ${id}`);
    return c.json({ ok: true });
  });

  // --- preview ---------------------------------------------------------------------------------

  /** What a given person will see: the template filled in, or an AI-written sample reminder. */
  routes.post('/broadcasts/preview', auth, read, async (c) => {
    const body = parseBody(z.object({
      kind: z.enum(['BROADCAST', 'PAYMENT', 'OQU']),
      template: z.string().max(4000).optional().default(''),
      amount: z.coerce.number().int().min(0).nullable().optional(),
      dueDate: z.string().max(20).nullable().optional(),
      month: z.string().max(20).nullable().optional(),
      link: z.string().max(500).nullable().optional(),
      language: z.enum(['RU', 'KK']).optional().default('RU'),
      recipient: recipientInput.partial().optional(),
    }), await c.req.json().catch(() => null), 'предпросмотр');
    const recipient = body.recipient ?? {};
    const name = recipient.parentName && !/^\+?\d/.test(recipient.parentName) ? recipient.parentName : null;
    if (body.kind === 'BROADCAST') {
      return c.json({
        text: renderTemplate(body.template, {
          name,
          child: recipient.childName ?? null,
          amount: recipient.amount ?? body.amount ?? null,
          date: recipient.date || body.dueDate || null,
          month: body.month ?? null,
          link: body.link ?? null,
        }),
      });
    }
    const text = await withSql(c.env, getWaitUntil(c), (sql) => writeReminder(c.env, sql, {
      kind: body.kind as 'PAYMENT' | 'OQU',
      language: body.language,
      attempt: 1,
      parentName: name,
      childName: recipient.childName ?? null,
      amount: recipient.amount ?? body.amount ?? null,
      dueDate: recipient.date || body.dueDate || null,
      month: body.month ?? null,
    }));
    return c.json({ text });
  });

  // --- campaigns -------------------------------------------------------------------------------

  routes.get('/broadcasts/campaigns', auth, read, async (c) => {
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql.unsafe<Row[]>(`
      SELECT bc.id, bc.kind, bc.name, bc.status, bc.schedule, bc."scheduleDay", bc."scheduleTime",
        bc."nextRunAt", bc."lastRunAt", bc.amount, bc."dueDate", bc.month, bc."createdAt",
        (SELECT count(*)::int FROM broadcast_recipients r WHERE r."campaignId" = bc.id) AS total,
        ${STATUS_COUNTS_SQL}
      FROM broadcast_campaigns bc
      ORDER BY bc."createdAt" DESC
      LIMIT 200
    `));
    return c.json({ items: rows });
  });

  routes.get('/broadcasts/campaigns/:id', auth, read, async (c) => {
    const id = c.req.param('id');
    const result = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const campaigns = await sql.unsafe<Row[]>(`
        SELECT bc.*, u.name AS "createdByName", ${STATUS_COUNTS_SQL}
        FROM broadcast_campaigns bc LEFT JOIN users u ON u.id = bc."createdById"
        WHERE bc.id = $1
      `, [id]);
      if (!campaigns[0]) throw notFound('Кампания не найдена');
      const recipients = await sql<Row[]>`
        SELECT r.id, r.phone, r."parentName", r."childName", r.vars, r.status, r.attempts, r."lastSentAt",
          r."repliedAt", r."completedAt", r.error, r."conversationId", r."channelType", r."clientId",
          cu.name AS "completedByName", co."aiEnabled",
          (SELECT m.text FROM messages m WHERE m.id = r."lastMessageId") AS "lastText"
        FROM broadcast_recipients r
        LEFT JOIN users cu ON cu.id = r."completedById"
        LEFT JOIN conversations co ON co.id = r."conversationId"
        WHERE r."campaignId" = ${id}
        ORDER BY r."createdAt" ASC
      `;
      return { ...campaigns[0], recipients };
    });
    return c.json(result);
  });

  routes.post('/broadcasts/campaigns', auth, read, async (c) => {
    assertAdmin(c);
    const body = parseBody(campaignSchema, await c.req.json().catch(() => null), 'кампания');
    const kind = body.kind as CampaignKind;
    const { valid, invalid } = cleanRecipients(body.recipients);
    if (!valid.length) throw validationError('Нет ни одного верного номера');
    if (kind === 'BROADCAST' && !body.template.trim()) throw validationError('Напишите текст сообщения');
    if (kind === 'PAYMENT') {
      if (!body.dueDate) throw validationError('Укажите срок оплаты');
      if (!body.amount && valid.some((item) => !item.amount)) {
        throw validationError('Укажите сумму: общую или у каждого получателя');
      }
    }
    if (kind === 'OQU' && !body.month) throw validationError('Выберите месяц табеля');
    if (kind !== 'BROADCAST' && (body.schedule === 'MONTHLY' || body.schedule === 'WEEKLY')) {
      throw validationError('Повтор по расписанию есть только у обычной рассылки');
    }

    const now = new Date();
    let nextRunAt: Date | null = now;
    if (body.schedule === 'ONCE') {
      nextRunAt = body.scheduleDate ? onceAt(body.scheduleDate, body.scheduleTime) : null;
      if (!nextRunAt) throw validationError('Укажите дату и время отправки');
    } else if (body.schedule === 'MONTHLY' || body.schedule === 'WEEKLY') {
      if (!body.scheduleDay) throw validationError(body.schedule === 'MONTHLY' ? 'Укажите число месяца' : 'Укажите день недели');
      if (body.schedule === 'WEEKLY' && body.scheduleDay > 7) throw validationError('День недели: 1–7');
      nextRunAt = nextRecurringRun(body.schedule, body.scheduleDay, body.scheduleTime, now);
    }

    const userId = c.get('authUser').id;
    const id = makeId();
    let skipped = 0;
    await withSql(c.env, getWaitUntil(c), async (sql) => {
      const settings = await loadBroadcastSettings(sql);
      await sql.begin(async (tx) => {
        const t = tx as unknown as Sql;
        await t`
          INSERT INTO broadcast_campaigns (
            id, kind, name, status, template, vars, amount, "dueDate", month, link, schedule, "scheduleTime",
            "scheduleDay", "nextRunAt", "reminderIntervalHours", "maxReminders", "createdById",
            "sourceCampaignId", "createdAt", "updatedAt"
          ) VALUES (
            ${id}, ${kind}, ${body.name}, 'SCHEDULED', ${body.template}, ${JSON.stringify({})}::jsonb,
            ${body.amount ?? null}, ${body.dueDate ?? null}, ${body.month ?? null}, ${body.link ?? null},
            ${body.schedule}, ${body.scheduleTime ?? null}, ${body.scheduleDay ?? null}, ${nextRunAt},
            ${body.reminderIntervalHours ?? settings.reminderIntervalHours},
            ${body.maxReminders ?? settings.maxReminders}, ${userId}, ${body.sourceCampaignId ?? null}, NOW(), NOW()
          )
        `;
        for (const item of valid) {
          const vars: Record<string, unknown> = {};
          if (item.amount) vars.amount = item.amount;
          if (item.date) vars.date = item.date;
          await t`
            INSERT INTO broadcast_recipients (
              id, "campaignId", phone, "parentName", "childName", vars, "clientId", status, "createdAt", "updatedAt"
            ) VALUES (
              ${makeId()}, ${id}, ${item.phone}, ${item.parentName ?? null}, ${item.childName ?? null},
              ${JSON.stringify(vars)}::jsonb,
              (SELECT id FROM clients WHERE "phoneNormalized" = ${item.phone.slice(1)}),
              'QUEUED', NOW(), NOW()
            )
            ON CONFLICT ("campaignId", phone) DO NOTHING
          `;
        }
        // Clients who asked to stop are kept in the list but never written to.
        await t`
          UPDATE broadcast_recipients r SET status = 'OPTED_OUT', error = 'клиент отписался'
          FROM clients cl
          WHERE r."campaignId" = ${id} AND cl.id = r."clientId" AND cl."broadcastOptOut" = TRUE
        `;
        // One parent, one reminder of a kind at a time: a number that is still waiting in another
        // running campaign of the same kind is not reminded twice (no double messages).
        if (kind !== 'BROADCAST') {
          const doubled = await t<{ id: string }[]>`
            UPDATE broadcast_recipients r SET status = 'REMOVED', "completedAt" = NOW(),
              error = 'уже есть в другой активной кампании: ' || other_c.name
            FROM broadcast_recipients other_r
            JOIN broadcast_campaigns other_c ON other_c.id = other_r."campaignId"
            WHERE r."campaignId" = ${id} AND r.status = 'QUEUED'
              AND other_r.phone = r.phone AND other_r."campaignId" <> ${id}
              AND other_c.kind = ${kind} AND other_c.status IN ('SCHEDULED', 'RUNNING', 'PAUSED')
              AND other_r.status IN ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED', 'PAID_PENDING')
            RETURNING r.id
          `;
          skipped = doubled.length;
        }
      });
      if (body.saveAsGroup?.trim()) {
        await saveGroup(sql, makeId(), body.saveAsGroup.trim(), valid, userId);
      }
      // «Отправить сейчас»: start right away instead of waiting for the next minute.
      if (body.schedule === 'NOW') {
        getWaitUntil(c)?.(withSql(c.env, undefined, (inner) => runBroadcasts(c.env, inner)).then(() => undefined).catch(() => undefined));
      }
    });
    await publishBroadcastUpdate(c.env, { campaignId: id });
    return c.json({ id, recipients: valid.length, invalid, nextRunAt, skipped }, 201);
  });

  routes.post('/broadcasts/campaigns/:id/pause', auth, read, async (c) => {
    assertAdmin(c);
    const ok = await withSql(c.env, getWaitUntil(c), (sql) => pauseCampaign(c.env, sql, c.req.param('id')));
    if (!ok) throw validationError('Эту кампанию нельзя поставить на паузу');
    return c.json({ ok: true });
  });

  routes.post('/broadcasts/campaigns/:id/resume', auth, read, async (c) => {
    assertAdmin(c);
    const ok = await withSql(c.env, getWaitUntil(c), (sql) => resumeCampaign(c.env, sql, c.req.param('id')));
    if (!ok) throw validationError('Кампания не на паузе');
    return c.json({ ok: true });
  });

  routes.post('/broadcasts/campaigns/:id/cancel', auth, read, async (c) => {
    assertAdmin(c);
    const ok = await withSql(c.env, getWaitUntil(c), (sql) => cancelCampaign(c.env, sql, c.req.param('id')));
    if (!ok) throw validationError('Кампания уже завершена или отменена');
    return c.json({ ok: true });
  });

  routes.delete('/broadcasts/campaigns/:id', auth, read, async (c) => {
    assertAdmin(c);
    const id = c.req.param('id');
    const deleted = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<{ id: string }[]>`
        DELETE FROM broadcast_campaigns WHERE id = ${id} AND status IN ('COMPLETED', 'CANCELLED') RETURNING id
      `;
      return rows.length > 0;
    });
    if (!deleted) throw validationError('Удалить можно только завершённую или отменённую кампанию');
    await publishBroadcastUpdate(c.env, { campaignId: id });
    return c.json({ ok: true });
  });

  /** «Оплата получена» (payment) or «Отметить выполненным вручную» (any campaign). */
  routes.post('/broadcasts/campaigns/:id/recipients/:rid/complete', auth, read, async (c) => {
    assertStaff(c);
    const body = parseBody(z.object({ type: z.enum(['PAID', 'DONE']) }), await c.req.json().catch(() => null), 'отметка');
    const campaignId = c.req.param('id');
    const recipientId = c.req.param('rid');
    const user = c.get('authUser');
    const updated = await withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<{ id: string }[]>`
        UPDATE broadcast_recipients SET status = ${body.type}, "completedAt" = NOW(), "completedById" = ${user.id},
          "dueAt" = NULL, error = NULL, "updatedAt" = NOW()
        WHERE id = ${recipientId} AND "campaignId" = ${campaignId}
        RETURNING id
      `;
      if (rows[0]) {
        await sql`
          DELETE FROM messages WHERE "broadcastRecipientId" = ${recipientId}
            AND status = 'PENDING'::"MessageStatus" AND (error IS NULL OR error NOT LIKE 'bridge_sending:%')
        `;
      }
      return rows.length > 0;
    });
    if (!updated) throw notFound('Получатель не найден');
    await publishBroadcastUpdate(c.env, { campaignId });
    return c.json({ ok: true });
  });

  routes.delete('/broadcasts/campaigns/:id/recipients/:rid', auth, read, async (c) => {
    assertAdmin(c);
    const ok = await withSql(c.env, getWaitUntil(c), (sql) =>
      removeRecipient(c.env, sql, c.req.param('id'), c.req.param('rid')));
    if (!ok) throw notFound('Получатель не найден');
    return c.json({ ok: true });
  });

  return routes;
}
