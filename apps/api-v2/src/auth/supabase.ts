import { serviceUnavailable, unauthorized, validationError } from '../lib/errors';

type SupabaseTokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
};

function supabaseAuthUrl(env: Env, path: string): string {
  const baseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) throw serviceUnavailable('Supabase Auth не настроен');
  return `${baseUrl}/auth/v1/${path.replace(/^\/+/, '')}`;
}

function supabaseHeaders(env: Env, extra?: HeadersInit): Headers {
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!key) throw serviceUnavailable('Supabase Auth не настроен');
  const headers = new Headers(extra);
  headers.set('apikey', key);
  headers.set('content-type', 'application/json');
  return headers;
}

export async function requestSupabaseToken(
  env: Env,
  grant: 'password' | 'refresh_token',
  payload: Record<string, string>,
): Promise<SupabaseTokenResponse> {
  let response: Response;
  try {
    response = await fetch(supabaseAuthUrl(env, `token?grant_type=${grant}`), {
      method: 'POST',
      headers: supabaseHeaders(env),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw serviceUnavailable('Supabase Auth временно недоступен');
  }

  if (response.status === 400 || response.status === 401) {
    throw unauthorized(
      grant === 'password' ? 'Неверный email или пароль' : 'Сессия недействительна',
    );
  }
  if (!response.ok) throw serviceUnavailable('Не удалось выполнить запрос Supabase Auth');

  const result = (await response.json().catch(() => null)) as
    | Partial<SupabaseTokenResponse>
    | null;
  if (
    !result ||
    typeof result.access_token !== 'string' ||
    typeof result.refresh_token !== 'string' ||
    typeof result.expires_in !== 'number'
  ) {
    throw serviceUnavailable('Supabase Auth вернул некорректный ответ');
  }
  return result as SupabaseTokenResponse;
}

export async function updateSupabasePassword(
  env: Env,
  accessToken: string,
  password: string,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(supabaseAuthUrl(env, 'user'), {
      method: 'PUT',
      headers: supabaseHeaders(env, { Authorization: `Bearer ${accessToken}` }),
      body: JSON.stringify({ password }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw serviceUnavailable('Supabase Auth временно недоступен');
  }

  if (response.status === 400) {
    throw validationError('Supabase Auth отклонил новый пароль');
  }
  if (response.status === 401) throw unauthorized('Сессия недействительна');
  if (!response.ok) throw serviceUnavailable('Не удалось обновить пароль Supabase Auth');
}

/** Best-effort revocation for an unlinked account or an explicit logout. */
export async function revokeSupabaseSession(
  env: Env,
  accessToken: string,
): Promise<void> {
  try {
    await fetch(supabaseAuthUrl(env, 'logout?scope=local'), {
      method: 'POST',
      headers: supabaseHeaders(env, { Authorization: `Bearer ${accessToken}` }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // Local logout should still succeed when Supabase Auth is temporarily unavailable.
  }
}
