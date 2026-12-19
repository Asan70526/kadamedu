import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTVerifyGetKey,
  type JWTPayload,
} from 'jose';
import { unauthorized } from '../lib/errors';
import type { SupabaseAccessClaims } from './types';

const jwksCache = new Map<string, JWTVerifyGetKey>();

export function getRemoteJwks(jwksUrl: string): JWTVerifyGetKey {
  const existing = jwksCache.get(jwksUrl);
  if (existing) return existing;
  const keySet = createRemoteJWKSet(new URL(jwksUrl));
  jwksCache.set(jwksUrl, keySet);
  return keySet;
}

export type VerifyAccessTokenInput = {
  token: string;
  issuer: string;
  audience: string;
  /** Remote JWKS URL (production / wrangler). */
  jwksUrl?: string;
  /** Injected key set for unit tests (local JWKS). */
  keySet?: JWTVerifyGetKey;
};

function asAudience(value: unknown): string | string[] | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    return value as string[];
  }
  return undefined;
}

export async function verifySupabaseAccessToken(
  input: VerifyAccessTokenInput,
): Promise<SupabaseAccessClaims> {
  const keySet =
    input.keySet ??
    (input.jwksUrl
      ? getRemoteJwks(input.jwksUrl)
      : (() => {
          throw unauthorized('JWKS не настроен');
        })());

  let payload: JWTPayload;
  try {
    const verified = await jwtVerify(input.token, keySet, {
      issuer: input.issuer,
      audience: input.audience,
    });
    payload = verified.payload;
  } catch {
    throw unauthorized('Недействительный токен');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub) throw unauthorized('В токене отсутствует sub');

  const aud = asAudience(payload.aud);
  if (!aud) throw unauthorized('В токене отсутствует aud');

  const goTrueRole = typeof payload.role === 'string' ? payload.role : undefined;
  if (goTrueRole === 'anon' || goTrueRole === 'service_role') {
    throw unauthorized('Недопустимая роль токена');
  }

  if (payload.is_anonymous === true) {
    throw unauthorized('Анонимный доступ запрещён');
  }

  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  if (!iss) throw unauthorized('В токене отсутствует iss');

  const exp = typeof payload.exp === 'number' ? payload.exp : NaN;
  if (!Number.isFinite(exp)) throw unauthorized('В токене отсутствует exp');

  return {
    sub,
    iss,
    aud,
    exp,
    role: goTrueRole,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    is_anonymous: payload.is_anonymous === true,
    session_id: typeof payload.session_id === 'string' ? payload.session_id : undefined,
  };
}

/** Derive issuer from SUPABASE_URL when SUPABASE_ISS is not set. */
export function resolveIssuer(env: Env): string {
  const explicit = env.SUPABASE_ISS?.trim();
  if (explicit) return explicit.replace(/\/$/, '');
  const base = env.SUPABASE_URL?.trim().replace(/\/$/, '');
  if (!base) throw unauthorized('SUPABASE_URL / SUPABASE_ISS не настроены');
  return `${base}/auth/v1`;
}

export function resolveJwksUrl(env: Env): string {
  const explicit = env.SUPABASE_JWKS_URL?.trim();
  if (explicit) return explicit;
  const base = env.SUPABASE_URL?.trim().replace(/\/$/, '');
  if (!base) throw unauthorized('SUPABASE_JWKS_URL / SUPABASE_URL не настроены');
  return `${base}/auth/v1/.well-known/jwks.json`;
}

export function resolveAudience(env: Env): string {
  return env.SUPABASE_JWT_AUD?.trim() || 'authenticated';
}
