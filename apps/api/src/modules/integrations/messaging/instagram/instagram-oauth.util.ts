import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type InstagramOAuthMode = 'unified' | 'legacy';

export type InstagramOAuthStatePayload = {
  userId: string;
  /** CRM branch / tenant binding when available. */
  branchId: string | null;
  nonce: string;
  exp: number;
  mode: InstagramOAuthMode;
};

export type BuildOAuthUrlInput = {
  appId: string;
  redirectUri: string;
  state: string;
  mode: InstagramOAuthMode;
  configId?: string;
  /** Legacy scopes only — never combined with config_id. */
  scopes?: string[];
  promptLogin?: boolean;
};

export type InstagramLinkedAsset = {
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  igUserId: string;
  igUsername?: string;
  igName?: string;
};

const STATE_TTL_MS = 10 * 60 * 1000;
const LEGACY_SCOPES = [
  'instagram_basic',
  'instagram_manage_messages',
  'pages_show_list',
  'pages_read_engagement',
  'pages_messaging',
  // Business Manager Page roles omit instagram_business_account without one of these.
  'ads_read',
  'business_management',
] as const;

export function getLegacyScopes(): string[] {
  return [...LEGACY_SCOPES];
}

export function buildInstagramOAuthUrl(input: BuildOAuthUrlInput): string {
  if (input.mode === 'unified') {
    if (!input.configId?.trim()) {
      throw new Error('META_CONFIG_ID required for Unified Login');
    }
    const url = new URL('https://www.facebook.com/dialog/oauth');
    url.searchParams.set('client_id', input.appId);
    url.searchParams.set('config_id', input.configId.trim());
    url.searchParams.set('redirect_uri', input.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('override_default_response_type', 'true');
    url.searchParams.set('display', 'popup');
    url.searchParams.set('state', input.state);
    if (input.promptLogin !== false) {
      url.searchParams.set('prompt', 'login');
    }
    // Unified Login: never send legacy scope with config_id.
    return url.toString();
  }

  const url = new URL('https://www.facebook.com/v21.0/dialog/oauth');
  url.searchParams.set('client_id', input.appId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set(
    'scope',
    (input.scopes?.length ? input.scopes : getLegacyScopes()).join(','),
  );
  return url.toString();
}

export function createSignedOAuthState(
  userId: string,
  mode: InstagramOAuthMode,
  secret: string,
  ttlMs = STATE_TTL_MS,
  branchId: string | null = null,
): { state: string; nonce: string; exp: number } {
  if (!userId?.trim()) throw new Error('userId required for OAuth state');
  if (!secret?.trim()) throw new Error('OAuth state signing secret missing');
  const nonce = randomBytes(16).toString('base64url');
  const exp = Date.now() + ttlMs;
  const payload: InstagramOAuthStatePayload = {
    userId: userId.trim(),
    branchId: branchId?.trim() || null,
    nonce,
    exp,
    mode,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = sign(body, secret);
  return { state: `${body}.${sig}`, nonce, exp };
}

export function parseAndVerifyOAuthState(
  stateRaw: string | undefined,
  secret: string,
  now = Date.now(),
): InstagramOAuthStatePayload {
  if (!stateRaw?.trim()) {
    throw new Error('missing_state');
  }
  if (!secret?.trim()) {
    throw new Error('oauth_secret_missing');
  }
  const [body, sig] = stateRaw.split('.');
  if (!body || !sig) {
    throw new Error('invalid_state_format');
  }
  const expected = sign(body, secret);
  if (!signaturesMatch(sig, expected)) {
    throw new Error('invalid_state_signature');
  }
  let payload: InstagramOAuthStatePayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as InstagramOAuthStatePayload;
  } catch {
    throw new Error('invalid_state_payload');
  }
  if (!payload.userId || !payload.nonce || !payload.exp || !payload.mode) {
    throw new Error('invalid_state_payload');
  }
  if (payload.branchId === undefined) {
    payload.branchId = null;
  }
  if (payload.exp < now) {
    throw new Error('expired_state');
  }
  return payload;
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url');
}

function signaturesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Pick Instagram-linked Page asset from Graph `/me/accounts` response. */
export function selectInstagramAsset(
  pages: Array<{
    id?: string;
    name?: string;
    access_token?: string;
    instagram_business_account?: { id?: string; username?: string; name?: string } | null;
  }>,
  preferredIgUserId?: string | null,
): InstagramLinkedAsset | null {
  const linked: InstagramLinkedAsset[] = [];
  for (const page of pages) {
    const ig = page.instagram_business_account;
    if (!page.id || !page.access_token || !ig?.id) continue;
    linked.push({
      pageId: page.id,
      pageName: page.name || page.id,
      pageAccessToken: page.access_token,
      igUserId: ig.id,
      igUsername: ig.username,
      igName: ig.name,
    });
  }
  if (!linked.length) return null;
  if (preferredIgUserId) {
    const preferred = linked.find((row) => row.igUserId === preferredIgUserId);
    if (preferred) return preferred;
  }
  return linked[0] ?? null;
}

/**
 * Authorization-code → access token (server-to-server).
 * Redirect-based Unified Login (dialog/oauth + redirect_uri) requires the same redirect_uri
 * on exchange (Meta OAuthException 100 / subcode 36008 if omitted or mismatched).
 * Legacy Facebook Login: same rule.
 */
export function buildTokenExchangeUrl(input: {
  appId: string;
  appSecret: string;
  code: string;
  mode: InstagramOAuthMode;
  redirectUri?: string;
  graphVersion?: string;
}): string {
  const version = input.graphVersion || 'v21.0';
  const url = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
  url.searchParams.set('client_id', input.appId);
  url.searchParams.set('client_secret', input.appSecret);
  url.searchParams.set('code', input.code);
  if (!input.redirectUri?.trim()) {
    throw new Error('redirect_uri required for token exchange (must match OAuth dialog)');
  }
  url.searchParams.set('redirect_uri', input.redirectUri.trim());
  return url.toString();
}
