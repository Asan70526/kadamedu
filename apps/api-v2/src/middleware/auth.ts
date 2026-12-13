import { createMiddleware } from 'hono/factory';
import {
  resolveAudience,
  resolveIssuer,
  resolveJwksUrl,
  verifySupabaseAccessToken,
  type VerifyAccessTokenInput,
} from '../auth/jwks';
import { resolveCrmUserByAuthSub } from '../auth/resolve-user';
import type { AuthUser } from '../auth/types';
import { withSql } from '../db/client';
import type { AppEnv } from '../env';
import { getWaitUntil } from '../lib/execution';
import { unauthorized } from '../lib/errors';

export type AuthVariables = {
  requestId: string;
  authUser: AuthUser;
  authSub: string;
};

/** Optional inject for unit tests (local JWKS). */
export type AuthVerifyOverride = Pick<VerifyAccessTokenInput, 'keySet'>;

declare module 'hono' {
  interface ContextVariableMap {
    authUser: AuthUser;
    authSub: string;
  }
}

function extractBearer(header: string | undefined, queryToken?: string | null): string {
  if (!header && queryToken) {
    if (queryToken.length > 4096 || /\s/.test(queryToken)) {
      throw unauthorized('Недействительный токен');
    }
    return queryToken;
  }
  if (!header) throw unauthorized('Требуется Authorization Bearer');
  const [scheme, token, ...rest] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token || rest.length > 0) {
    throw unauthorized('Требуется Authorization Bearer');
  }
  return token;
}

export function createAuthRequired(
  override?: AuthVerifyOverride,
  options: { allowQueryToken?: boolean } = {},
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const token = extractBearer(
      c.req.header('authorization'),
      options.allowQueryToken ? new URL(c.req.url).searchParams.get('token') : null,
    );
    const claims = await verifySupabaseAccessToken({
      token,
      issuer: resolveIssuer(c.env),
      audience: resolveAudience(c.env),
      jwksUrl: override?.keySet ? undefined : resolveJwksUrl(c.env),
      keySet: override?.keySet,
    });

    const user = await withSql(c.env, getWaitUntil(c), (sql) =>
      resolveCrmUserByAuthSub(sql, claims.sub),
    );

    c.set('authUser', user);
    c.set('authSub', claims.sub);
    await next();
  });
}

export const authRequired = createAuthRequired();
