import { Hono } from 'hono';
import { dbSource, pingDatabase, withSql } from '../../db/client';
import type { AppEnv } from '../../env';
import { getWaitUntil } from '../../lib/execution';
import { logError } from '../../lib/logger';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/health', async (c) => {
  const database = await pingDatabase(c.env);
  const status =
    database === 'up' ? 'ok' : database === 'unconfigured' ? 'ok' : 'degraded';

  return c.json({
    status,
    database,
    source: dbSource(c.env),
    service: 'kadamedu-api-v2',
    environment: c.env.ENVIRONMENT ?? 'unknown',
    timestamp: new Date().toISOString(),
  });
});

/** Safe Hyperdrive/SQL smoke — no secrets, no table dumps. */
healthRoutes.get('/health/db', async (c) => {
  const source = dbSource(c.env);
  if (source === 'none') {
    return c.json(
      {
        connected: false,
        source,
        error: 'database_unconfigured',
        requestId: c.get('requestId'),
      },
      503,
    );
  }

  try {
    const rows = await withSql(c.env, getWaitUntil(c), async (sql) => {
      return sql<{ connected: number }[]>`SELECT 1 AS connected`;
    });
    const connected = Number(rows[0]?.connected) === 1;
    return c.json({
      connected,
      source,
      service: 'kadamedu-api-v2',
      requestId: c.get('requestId'),
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'db_error';
    logError('Database health query failed', {
      requestId: c.get('requestId'),
      message: message
        .replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgres://[REDACTED]@')
        .replace(/password=\S+/gi, 'password=[REDACTED]')
        .slice(0, 200),
    });
    return c.json(
      {
        connected: false,
        source,
        error: 'query_failed',
        // Dev-only short message; never connection strings.
        message:
          (c.env.ENVIRONMENT || '') === 'development' ? message.slice(0, 200) : undefined,
        requestId: c.get('requestId'),
      },
      503,
    );
  }
});
