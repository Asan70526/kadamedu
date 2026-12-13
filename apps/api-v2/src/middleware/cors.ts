import { cors } from 'hono/cors';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';

export function createCorsMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const raw = c.env.CORS_ORIGINS || '';
    const origins = raw
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);

    const handler = cors({
      origin: (origin) => {
        if (!origin) return origins[0] ?? '*';
        return origins.includes(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
      exposeHeaders: ['X-Request-Id'],
      maxAge: 86400,
    });

    return handler(c, next);
  };
}
