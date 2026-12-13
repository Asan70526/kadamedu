import { loginSchema } from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import {
  resolveAudience,
  resolveIssuer,
  resolveJwksUrl,
  verifySupabaseAccessToken,
} from '../../auth/jwks';
import { resolveCrmUserByAuthSub } from '../../auth/resolve-user';
import {
  revokeSupabaseSession,
  requestSupabaseToken,
  updateSupabasePassword,
} from '../../auth/supabase';
import type { AuthUser } from '../../auth/types';
import { createAuthRequired } from '../../middleware/auth';
import type { AppEnv } from '../../env';
import { withSql } from '../../db/client';
import { getWaitUntil } from '../../lib/execution';
import { AppError, unauthorized, validationError } from '../../lib/errors';

const refreshSchema = z.object({ refreshToken: z.string().trim().min(1) });
const passwordSchema = z.object({ password: z.string().min(8).max(128) });

function parseBody<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw validationError(`Некорректные данные: ${label}`, result.error.flatten());
  }
  return result.data;
}

async function readBody(c: Context<AppEnv>): Promise<unknown> {
  return c.req.json().catch(() => null);
}

async function resolveSessionUser(
  c: Context<AppEnv>,
  accessToken: string,
  updateLastLogin: boolean,
  keySet?: JWTVerifyGetKey,
): Promise<AuthUser> {
  const env = c.env;
  const claims = await verifySupabaseAccessToken({
    token: accessToken,
    issuer: resolveIssuer(env),
    audience: resolveAudience(env),
    jwksUrl: keySet ? undefined : resolveJwksUrl(env),
    keySet,
  });

  try {
    return await withSql(env, getWaitUntil(c), async (sql) => {
      const user = await resolveCrmUserByAuthSub(sql, claims.sub);
      if (updateLastLogin) {
        await sql`
          UPDATE users
          SET "lastLoginAt" = NOW()
          WHERE supabase_auth_id = ${claims.sub}::uuid
        `;
      }
      return user;
    });
  } catch (error) {
    if (error instanceof AppError && error.status === 401) {
      await revokeSupabaseSession(env, accessToken);
    }
    throw error;
  }
}

function sessionPayload(
  token: Awaited<ReturnType<typeof requestSupabaseToken>>,
  user: AuthUser,
) {
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresIn: token.expires_in,
    user,
  };
}

function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, ...rest] = header.trim().split(/\s+/);
  return scheme?.toLowerCase() === 'bearer' && token && rest.length === 0 ? token : null;
}

export function authRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(
    options?.keySet ? { keySet: options.keySet } : undefined,
  );

  routes.post('/auth/login', async (c) => {
    const body = parseBody(loginSchema, await readBody(c), 'login');
    const token = await requestSupabaseToken(c.env, 'password', {
      email: body.email,
      password: body.password,
    });
    const user = await resolveSessionUser(c, token.access_token, true, options?.keySet);
    return c.json(sessionPayload(token, user));
  });

  routes.post('/auth/refresh', async (c) => {
    const body = parseBody(refreshSchema, await readBody(c), 'refresh');
    const token = await requestSupabaseToken(c.env, 'refresh_token', {
      refresh_token: body.refreshToken,
    });
    const user = await resolveSessionUser(c, token.access_token, false, options?.keySet);
    return c.json(sessionPayload(token, user));
  });

  routes.post('/auth/logout', async (c) => {
    const token = bearerToken(c.req.header('authorization'));
    if (token) await revokeSupabaseSession(c.env, token);
    return c.json({ ok: true });
  });

  routes.post('/auth/password', auth, async (c) => {
    const token = bearerToken(c.req.header('authorization'));
    if (!token) throw unauthorized('Требуется Authorization Bearer');
    const body = parseBody(passwordSchema, await readBody(c), 'новый пароль');
    await updateSupabasePassword(c.env, token, body.password);
    return c.json({ ok: true });
  });

  routes.get('/auth/me', auth, (c) => {
    const user = c.get('authUser');
    return c.json({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      branchId: user.branchId,
      avatarUrl: user.avatarUrl,
      phone: user.phone ?? null,
      isActive: user.isActive ?? true,
      lastLoginAt: user.lastLoginAt ?? null,
      branch: user.branch ?? null,
      permissions: user.permissions,
    });
  });

  return routes;
}
