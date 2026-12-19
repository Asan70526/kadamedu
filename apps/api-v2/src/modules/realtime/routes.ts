import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import type { AppEnv } from '../../env';
import { serviceUnavailable, forbidden } from '../../lib/errors';
import { createAuthRequired } from '../../middleware/auth';

export function createRealtimeRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(
    options?.keySet ? { keySet: options.keySet } : undefined,
    { allowQueryToken: true },
  );

  routes.get('/realtime', auth, async (c) => {
    const origin = c.req.header('origin');
    if (origin) {
      const allowedOrigins = (c.env.CORS_ORIGINS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      if (!allowedOrigins.includes(origin)) throw forbidden('Источник WebSocket не разрешён');
    }
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
      return c.json({ message: 'Требуется WebSocket upgrade' }, 426);
    }

    const durableObjects = c.env.REALTIME;
    if (!durableObjects) throw serviceUnavailable('Realtime не настроен');
    const user = c.get('authUser');
    if (!user.permissions.includes('conversations:read')) {
      throw forbidden('Недостаточно прав для realtime');
    }

    const id = durableObjects.idFromName('kadamedu-realtime-v1');
    const stub = durableObjects.get(id);
    const request = new Request('https://realtime.internal/connect', {
      method: 'GET',
      headers: {
        Upgrade: 'websocket',
        'x-realtime-user-id': user.id,
        'x-realtime-user-role': user.role,
      },
    });
    return stub.fetch(request);
  });

  return routes;
}
