import { Hono } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql } from '../../db/client';
import type { AppEnv } from '../../env';
import { serviceUnavailable, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { loadHandoffTimings } from './service';

const timingsSchema = z.object({
  reminderMinutes: z.number().int().min(1).max(1440),
  escalationMinutes: z.number().int().min(1).max(10080),
  overdueHours: z.number().int().min(1).max(720),
});

function botUsername(env: Env): string {
  return (env.TELEGRAM_BOT_USERNAME || 'kadamedukrgbot').replace(/^@/, '').trim();
}

/** Staff alerts in Telegram (linking from the CRM profile) and the handoff timing settings. */
export function createHandoffRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);

  routes.get('/me/telegram', auth, async (c) => {
    const user = c.get('authUser');
    const rows = await withSql(c.env, getWaitUntil(c), (sql) => sql<{ linked: boolean }[]>`
      SELECT ("telegramChatId" IS NOT NULL) AS linked FROM users WHERE id = ${user.id}
    `);
    return c.json({ linked: Boolean(rows[0]?.linked), botUsername: botUsername(c.env) });
  });

  /** One-time link: opens the bot with /start link_<code>; valid for 15 minutes. */
  routes.post('/me/telegram/link', auth, async (c) => {
    if (!c.env.TELEGRAM_BOT_TOKEN?.trim()) throw serviceUnavailable('Telegram-бот не настроен');
    const user = c.get('authUser');
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    const code = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    await withSql(c.env, getWaitUntil(c), (sql) => sql`
      UPDATE users SET "telegramLinkCode" = ${code},
        "telegramLinkExpiresAt" = NOW() + interval '15 minutes', "updatedAt" = NOW()
      WHERE id = ${user.id}
    `);
    return c.json({ url: `https://t.me/${botUsername(c.env)}?start=link_${code}`, expiresInMinutes: 15 });
  });

  routes.delete('/me/telegram', auth, async (c) => {
    const user = c.get('authUser');
    await withSql(c.env, getWaitUntil(c), (sql) => sql`
      UPDATE users SET "telegramChatId" = NULL, "telegramLinkCode" = NULL, "telegramLinkExpiresAt" = NULL,
        "updatedAt" = NOW()
      WHERE id = ${user.id}
    `);
    return c.json({ ok: true });
  });

  routes.get('/handoff/settings', auth, requirePermission('conversations:read'), async (c) => {
    const timings = await withSql(c.env, getWaitUntil(c), (sql) => loadHandoffTimings(sql));
    return c.json(timings);
  });

  routes.put('/handoff/settings', auth, requirePermission('ai:write'), async (c) => {
    const body = timingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw validationError('Некорректные настройки', body.error.flatten());
    const value = body.data;
    if (value.escalationMinutes < value.reminderMinutes) {
      throw validationError('Уведомление администратору должно быть позже напоминания менеджеру');
    }
    await withSql(c.env, getWaitUntil(c), (sql) => sql`
      UPDATE ai_settings SET "handoffReminderMinutes" = ${value.reminderMinutes},
        "handoffEscalationMinutes" = ${value.escalationMinutes},
        "handoffOverdueHours" = ${value.overdueHours}, "updatedAt" = NOW()
      WHERE id = 'singleton'
    `);
    return c.json(value);
  });

  return routes;
}
