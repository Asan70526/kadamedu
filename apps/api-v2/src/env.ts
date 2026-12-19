import type { AuthUser } from './auth/types';

export type AppEnv = {
  Bindings: Env;
  Variables: {
    requestId: string;
    authUser: AuthUser;
    authSub: string;
  };
};

export function resolveDatabaseUrl(env: Env): string | null {
  // In wrangler/workerd always prefer Hyperdrive (localConnectionString proxies TCP).
  // Direct LOCAL_DATABASE_URL from the isolate often hangs on Windows.
  const fromHyperdrive = env.HYPERDRIVE?.connectionString?.trim();
  if (fromHyperdrive) return fromHyperdrive;
  const workerLocal = env.LOCAL_DATABASE_URL_WORKER?.trim();
  if (workerLocal) return workerLocal;
  const local = env.LOCAL_DATABASE_URL?.trim();
  if (local) return local;
  return null;
}
