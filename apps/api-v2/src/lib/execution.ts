import type { Context } from 'hono';
import type { AppEnv } from '../env';

/** Safe waitUntil accessor — app.request() in tests has no ExecutionContext. */
export function getWaitUntil(
  c: Context<AppEnv>,
): ((promise: Promise<unknown>) => void) | undefined {
  try {
    const ctx = c.executionCtx;
    return ctx.waitUntil.bind(ctx);
  } catch {
    return undefined;
  }
}
