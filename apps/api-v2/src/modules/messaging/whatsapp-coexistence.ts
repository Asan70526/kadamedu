import { serviceUnavailable, validationError } from '../../lib/errors';

export type CoexistenceSession = {
  wabaId?: string;
  phoneNumberId?: string;
  event?: string;
};

export type CoexistencePhone = {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  isOnBizApp: boolean | null;
  platformType: string | null;
};

function graphVersion(env: Env): string {
  return /^v\d+\.\d+$/.test(env.META_GRAPH_API_VERSION?.trim() ?? '')
    ? env.META_GRAPH_API_VERSION!.trim()
    : 'v21.0';
}

function requireMetaApp(env: Env): { appId: string; appSecret: string; configId: string } {
  const appId = env.META_APP_ID?.trim();
  const appSecret = env.META_APP_SECRET?.trim();
  const configId = env.META_CONFIG_ID?.trim();
  if (!appId || !appSecret || !configId) {
    throw serviceUnavailable(
      'WhatsApp Coexistence не настроен: задайте META_APP_ID, META_APP_SECRET и META_CONFIG_ID.',
    );
  }
  return { appId, appSecret, configId };
}

async function readJson(response: Response): Promise<Record<string, any>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === 'object' ? (value as Record<string, any>) : {};
  } catch {
    return {};
  }
}

export function coexistenceSignupConfig(env: Env) {
  const { appId, configId } = requireMetaApp(env);
  return {
    appId,
    configId,
    featureType: 'whatsapp_business_app_onboarding' as const,
    graphVersion: graphVersion(env),
    sdkVersion: 'v21.0',
  };
}

/** Candidate redirect_uri values, in order, for a code issued by the Facebook JS SDK popup. */
export function redirectUriCandidates(pageUrl?: string, dialogRedirectUri?: string): Array<string | undefined> {
  const out: Array<string | undefined> = dialogRedirectUri ? [dialogRedirectUri, undefined] : [undefined];
  if (pageUrl) {
    try {
      const url = new URL(pageUrl);
      out.push(pageUrl, `${url.origin}${url.pathname}`, `${url.origin}/`);
    } catch {
      /* ignore malformed page URL */
    }
  }
  // Redirect target the JS SDK dialog itself uses.
  out.push('https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46', '');
  return out.filter((value, index) => out.indexOf(value) === index);
}

/**
 * Exchange Embedded Signup authorization code for a Business Integration System User token.
 * Meta sometimes insists on a redirect_uri equal to the one implied by the SDK dialog, so on a
 * redirect_uri mismatch we retry with the page URL variants (a failed validation does not consume the code).
 */
export async function exchangeEmbeddedSignupCode(
  env: Env,
  code: string,
  fetcher: typeof fetch = fetch,
  pageUrl?: string,
  dialogRedirectUri?: string,
): Promise<string> {
  const { appId, appSecret } = requireMetaApp(env);
  let last: { status: number; body: Record<string, any> } | null = null;

  for (const redirectUri of redirectUriCandidates(pageUrl, dialogRedirectUri)) {
    const url = new URL(`https://graph.facebook.com/${graphVersion(env)}/oauth/access_token`);
    url.searchParams.set('client_id', appId);
    url.searchParams.set('client_secret', appSecret);
    url.searchParams.set('code', code);
    if (redirectUri !== undefined) url.searchParams.set('redirect_uri', redirectUri);

    const response = await fetcher(url.toString(), { method: 'GET', signal: AbortSignal.timeout(15_000) });
    const body = await readJson(response);
    const token = body.access_token;
    if (response.ok && typeof token === 'string' && token) return token;

    last = { status: response.status, body };
    const message = String(body.error?.message ?? '');
    // Keep trying other candidates on redirect/domain mismatches; stop on anything else (e.g. expired code).
    if (!/redirect_uri|can't load url|app's domains/i.test(message)) break;
  }

  const metaMessage = typeof last?.body.error?.message === 'string' ? last.body.error.message : null;
  console.warn('coexistence: code exchange failed', {
    status: last?.status ?? null,
    code: last?.body.error?.code ?? null,
    subcode: last?.body.error?.error_subcode ?? null,
    message: metaMessage,
  });
  throw validationError(
    `Не удалось обменять код Embedded Signup на access token${metaMessage ? `. Meta: ${metaMessage}` : ''}`,
    { status: last?.status ?? null, code: last?.body.error?.code ?? null, subcode: last?.body.error?.error_subcode ?? null },
  );
}

export async function listWabaPhoneNumbers(
  env: Env,
  accessToken: string,
  wabaId: string,
  fetcher: typeof fetch = fetch,
): Promise<CoexistencePhone[]> {
  const url = new URL(
    `https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(wabaId)}/phone_numbers`,
  );
  url.searchParams.set(
    'fields',
    'id,display_phone_number,verified_name,is_on_biz_app,platform_type',
  );
  const response = await fetcher(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw validationError('Не удалось получить phone numbers для WABA', {
      status: response.status,
      code: body.error?.code ?? null,
    });
  }
  const data = Array.isArray(body.data) ? body.data : [];
  return data
    .map((row: Record<string, any>) => ({
      id: String(row.id ?? ''),
      displayPhoneNumber: typeof row.display_phone_number === 'string' ? row.display_phone_number : null,
      verifiedName: typeof row.verified_name === 'string' ? row.verified_name : null,
      isOnBizApp: typeof row.is_on_biz_app === 'boolean' ? row.is_on_biz_app : null,
      platformType: typeof row.platform_type === 'string' ? row.platform_type : null,
    }))
    .filter((row: CoexistencePhone) => Boolean(row.id));
}

type WabaDiscovery = { wabaIds: string[]; scopes: string[] };

async function graphGet(
  env: Env,
  path: string,
  accessToken: string,
  fetcher: typeof fetch,
): Promise<Record<string, any> | null> {
  const response = await fetcher(`https://graph.facebook.com/${graphVersion(env)}/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return null;
  return readJson(response);
}

/**
 * Find the WABA the customer just shared when the browser did not pass waba_id.
 * 1. debug_token: targets of the whatsapp_* scopes are WABA ids.
 * 2. business_management targets are business portfolios: read their owned/client WABAs.
 * 3. /me/businesses as a last resort.
 */
async function discoverWabaIdsFromToken(
  env: Env,
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<WabaDiscovery> {
  const { appId, appSecret } = requireMetaApp(env);
  const url = new URL(`https://graph.facebook.com/${graphVersion(env)}/debug_token`);
  url.searchParams.set('input_token', accessToken);
  url.searchParams.set('access_token', `${appId}|${appSecret}`);
  const response = await fetcher(url.toString(), { signal: AbortSignal.timeout(15_000) });
  const body = response.ok ? await readJson(response) : {};
  const granular: Array<Record<string, any>> = Array.isArray(body.data?.granular_scopes)
    ? body.data.granular_scopes
    : [];
  const scopes = granular.map((scope) => String(scope?.scope ?? '')).filter(Boolean);
  const targetsOf = (name: (scope: string) => boolean) =>
    granular
      .filter((scope) => name(String(scope?.scope ?? '')))
      .flatMap((scope) => (Array.isArray(scope?.target_ids) ? scope.target_ids : []))
      .map((id: unknown) => String(id ?? '').trim())
      .filter(Boolean);

  const wabaIds = new Set<string>(targetsOf((scope) => scope.startsWith('whatsapp_business')));
  if (wabaIds.size) return { wabaIds: [...wabaIds], scopes };

  const businessIds = new Set<string>(targetsOf((scope) => scope === 'business_management'));
  if (!businessIds.size) {
    const me = await graphGet(env, 'me/businesses?fields=id&limit=25', accessToken, fetcher);
    for (const row of Array.isArray(me?.data) ? me.data : []) if (row?.id) businessIds.add(String(row.id));
  }
  for (const businessId of businessIds) {
    for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
      const result = await graphGet(
        env,
        `${encodeURIComponent(businessId)}/${edge}?fields=id&limit=25`,
        accessToken,
        fetcher,
      );
      for (const row of Array.isArray(result?.data) ? result.data : []) if (row?.id) wabaIds.add(String(row.id));
    }
  }
  return { wabaIds: [...wabaIds], scopes };
}

export async function resolveCoexistencePhone(
  env: Env,
  accessToken: string,
  session: CoexistenceSession,
  fetcher: typeof fetch = fetch,
): Promise<{ wabaId: string; phone: CoexistencePhone }> {
  let wabaId = session.wabaId?.trim() || '';
  if (!wabaId) {
    const discovered = await discoverWabaIdsFromToken(env, accessToken, fetcher);
    // Prefer a WABA that actually has a number on the WhatsApp Business app (Coexistence).
    for (const candidate of discovered.wabaIds) {
      const phones = await listWabaPhoneNumbers(env, accessToken, candidate, fetcher).catch(() => []);
      if (phones.some((phone) => phone.isOnBizApp === true)) {
        wabaId = candidate;
        break;
      }
      if (!wabaId && phones.length) wabaId = candidate;
    }
    // A WABA without numbers yet (QR step not finished) still beats "nothing found": the phone
    // check below then gives a precise error.
    if (!wabaId && discovered.wabaIds.length) wabaId = discovered.wabaIds[0]!;
    if (!wabaId) {
      console.warn('coexistence: no WABA found', { scopes: discovered.scopes });
      throw validationError(
        'Meta выдала доступ, но не передала ни одного аккаунта WhatsApp Business. ' +
          'В окне Meta на шаге выбора аккаунта WhatsApp выберите или создайте аккаунт и отметьте номер. ' +
          `Права: ${discovered.scopes.join(', ') || 'нет'}.`,
        { scopes: discovered.scopes },
      );
    }
  }

  const phones = await listWabaPhoneNumbers(env, accessToken, wabaId, fetcher);
  if (!phones.length) {
    throw validationError(
      `Аккаунт WhatsApp Business ${wabaId} подключён, но номера в нём нет. ` +
        'Пройдите подключение ещё раз до конца: выберите «Подключить приложение WhatsApp Business» и отсканируйте QR-код в приложении на телефоне.',
    );
  }

  const preferredId = session.phoneNumberId?.trim();
  const selected =
    (preferredId ? phones.find((phone) => phone.id === preferredId) : undefined) ||
    phones.find((phone) => phone.isOnBizApp === true) ||
    phones[0];
  if (!selected) throw validationError('Не удалось выбрать Phone Number ID');
  return { wabaId, phone: selected };
}

export async function subscribeWabaWebhooks(
  env: Env,
  accessToken: string,
  wabaId: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const response = await fetcher(
    `https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(wabaId)}/subscribed_apps`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(15_000),
    },
  );
  const body = await readJson(response);
  if (!response.ok || body.success !== true) {
    throw validationError('Не удалось подписать WABA на webhooks приложения', {
      status: response.status,
      code: body.error?.code ?? null,
    });
  }
}

export async function requestSmbAppDataSync(
  env: Env,
  accessToken: string,
  phoneNumberId: string,
  syncType: 'smb_app_state_sync' | 'history',
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; requestId: string | null; declinedOrAlreadySynced: boolean }> {
  const response = await fetcher(
    `https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(phoneNumberId)}/smb_app_data`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        sync_type: syncType,
      }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  const body = await readJson(response);
  if (response.ok) {
    return {
      ok: true,
      requestId: typeof body.request_id === 'string' ? body.request_id : null,
      declinedOrAlreadySynced: false,
    };
  }
  // 100 / already synced / declined paths should not fail onboarding.
  return {
    ok: false,
    requestId: null,
    declinedOrAlreadySynced: true,
  };
}
