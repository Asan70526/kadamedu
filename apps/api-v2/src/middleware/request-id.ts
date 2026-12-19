import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';

export const requestIdMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const incoming = c.req.header('x-request-id')?.trim();
  const requestId = incoming && incoming.length > 0 ? incoming : crypto.randomUUID();
  c.set('requestId', requestId);
  c.header('X-Request-Id', requestId);
  // Default-deny caching for CRM API data, including auth failures and unknown
  // routes. Public endpoints own their explicit cache policy.
  if (!c.req.path.startsWith('/api/v1/public/')) {
    c.header('Cache-Control', 'private, no-store');
  }
  await next();
});
