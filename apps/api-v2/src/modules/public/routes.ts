import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { withSql } from '../../db/client';
import type { AppEnv } from '../../env';
import { getWaitUntil } from '../../lib/execution';
import { parseParam } from '../../lib/validate';
import { createPublicLead } from './leads';
import {
  PUBLIC_CACHE,
  getPublicBranchBySlug,
  getPublicCourseBySlug,
  getPublicSite,
  listPublicBranches,
} from './queries';
import { getPublicGroupsOverview } from './groups-overview';

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, 'Некорректный slug');

export const publicRoutes = new Hono<AppEnv>();

const PUBLIC_CACHE_TTL_SECONDS = 60;
const PUBLIC_CACHE_HIT =
  'public, max-age=0, s-maxage=60, stale-while-revalidate=300';

async function cachedPublicJson<T>(
  c: Context<AppEnv>,
  load: () => Promise<T>,
): Promise<Response> {
  const cacheUrl = new URL(c.req.url);
  cacheUrl.search = '';
  const key = new Request(cacheUrl, { method: 'GET' });
  const cache = typeof caches === 'undefined' ? undefined : caches.default;
  if (cache) {
    const cached = await cache.match(key).catch(() => undefined);
    if (cached) {
      const storedAt = Number(cached.headers.get('X-Worker-Cache-Stored-At'));
      const ageMs = Date.now() - storedAt;
      if (Number.isFinite(storedAt) && storedAt > 0 && ageMs >= 0 &&
          ageMs <= PUBLIC_CACHE_TTL_SECONDS * 1_000) {
        const response = new Response(cached.body, cached);
        response.headers.delete('X-Worker-Cache-Stored-At');
        response.headers.set('Cache-Control', PUBLIC_CACHE_HIT);
        response.headers.set('X-Worker-Cache', 'HIT');
        return response;
      }
      await cache.delete(key).catch(() => false);
    }
  }

  const response = c.json(await load());
  response.headers.set('Cache-Control', PUBLIC_CACHE);
  response.headers.set('X-Worker-Cache', 'MISS');
  if (cache) {
    response.headers.set('X-Worker-Cache-Stored-At', String(Date.now()));
    const entry = response.clone();
    response.headers.delete('X-Worker-Cache-Stored-At');
    const write = cache.put(key, entry).catch(() => undefined);
    const waitUntil = getWaitUntil(c);
    if (waitUntil) waitUntil(write);
    else await write;
  }
  return response;
}

publicRoutes.get('/public/site', async (c) => {
  return cachedPublicJson(c, () =>
    withSql(c.env, getWaitUntil(c), (sql) => getPublicSite(sql)),
  );
});

publicRoutes.get('/public/courses/:slug', async (c) => {
  const slug = parseParam(slugSchema, c.req.param('slug'), 'slug');
  return cachedPublicJson(c, () =>
    withSql(c.env, getWaitUntil(c), (sql) => getPublicCourseBySlug(sql, slug)),
  );
});

publicRoutes.get('/public/branches', async (c) => {
  return cachedPublicJson(c, () =>
    withSql(c.env, getWaitUntil(c), (sql) => listPublicBranches(sql)),
  );
});

publicRoutes.get('/public/branches/:slug', async (c) => {
  const slug = parseParam(slugSchema, c.req.param('slug'), 'slug');
  return cachedPublicJson(c, () =>
    withSql(c.env, getWaitUntil(c), (sql) => getPublicBranchBySlug(sql, slug)),
  );
});

/** Aggregated groups/students for public site. No child PII. */
publicRoutes.get('/public/groups-overview', async (c) => {
  const payload = await withSql(c.env, getWaitUntil(c), (sql) => getPublicGroupsOverview(sql));
  const response = c.json(payload);
  response.headers.set('Cache-Control', 'no-store');
  return response;
});

publicRoutes.post('/public/leads', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    undefined;
  const payload = await withSql(c.env, getWaitUntil(c), (sql) =>
    createPublicLead(sql, c.env, body, { ip }),
  );
  if (payload.leadId) {
    const { enqueueLeadOutreach } = await import('../ai/lead-outreach');
    try {
      await enqueueLeadOutreach(c.env, payload.leadId);
    } catch {
      // Outreach is best-effort; lead is already created.
    }
  }
  return c.json(payload, 201);
});
