import postgres from 'postgres';
import { resolveDatabaseUrl } from '../env';
import { serviceUnavailable } from '../lib/errors';

export type Sql = ReturnType<typeof postgres>;

/**
 * Create a request-scoped postgres.js client. Hyperdrive pools origin
 * connections across requests; postgres.js clients must not cross Worker
 * request contexts. Do not force SSL when using Hyperdrive.connectionString.
 */
export function tryGetSql(env: Env): Sql | null {
  const url = resolveDatabaseUrl(env);
  if (!url) return null;

  const usingHyperdrive = Boolean(env.HYPERDRIVE?.connectionString?.trim());
  return postgres(url, {
    max: 5,
    fetch_types: false,
    // The production Hyperdrive origin uses Supabase's session pooler (5432),
    // which supports prepared statements and Hyperdrive query caching.
    prepare: true,
    connect_timeout: 5,
    idle_timeout: 20,
    ...(usingHyperdrive ? {} : { ssl: 'require' as const }),
  });
}

export function requireSql(env: Env): Sql {
  const sql = tryGetSql(env);
  if (!sql) {
    throw serviceUnavailable(
      'База данных недоступна: настройте Hyperdrive binding или LOCAL_DATABASE_URL',
    );
  }
  return sql;
}

export async function withSql<T>(
  env: Env,
  waitUntil: ((promise: Promise<unknown>) => void) | undefined,
  run: (sql: Sql) => Promise<T>,
): Promise<T> {
  const sql = requireSql(env);
  try {
    return await run(sql);
  } finally {
    // Hyperdrive owns and reuses the origin pool. Its Worker-side connection is
    // request-scoped and is cleaned up by the runtime when this request ends.
    if (!env.HYPERDRIVE?.connectionString?.trim()) {
      const ending = sql.end({ timeout: 2 }).catch(() => undefined);
      if (waitUntil) waitUntil(ending);
      else await ending;
    }
  }
}

export async function pingDatabase(env: Env): Promise<'up' | 'down' | 'unconfigured'> {
  const sql = tryGetSql(env);
  if (!sql) return 'unconfigured';
  try {
    await Promise.race([
      sql`SELECT 1`,
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('db_ping_timeout')), 5_000);
      }),
    ]);
    return 'up';
  } catch {
    return 'down';
  } finally {
    if (!env.HYPERDRIVE?.connectionString?.trim()) {
      await sql.end({ timeout: 2 }).catch(() => undefined);
    }
  }
}

export function dbSource(env: Env): 'hyperdrive' | 'local' | 'none' {
  if (env.HYPERDRIVE?.connectionString?.trim()) return 'hyperdrive';
  if (env.LOCAL_DATABASE_URL_WORKER?.trim() || env.LOCAL_DATABASE_URL?.trim()) return 'local';
  return 'none';
}
