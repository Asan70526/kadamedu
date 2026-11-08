/**
 * Diagnostic probe for Meta /oauth/access_token error shapes.
 * Does NOT print secrets, codes, or tokens — only error metadata and param NAMES.
 * Uses intentionally invalid codes; does not change production OAuth logic.
 */
import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
config({ path: resolve(root, '.env') });

const appId = (process.env.META_APP_ID || '').trim();
const appSecret = (process.env.META_APP_SECRET || '').trim();
const redirectUri = (process.env.META_REDIRECT_URI || '').trim();

function redactMessage(message) {
  if (!message) return 'n/a';
  return String(message)
    .replace(/EAA[A-Za-z0-9]+/g, '[REDACTED_TOKEN]')
    .replace(/AQ[A-Za-z0-9_-]{20,}/g, '[REDACTED_CODE]')
    .replace(/[0-9a-f]{32}/gi, '[REDACTED_HEX]')
    .slice(0, 300);
}

async function probe(label, params) {
  const url = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') url.searchParams.set(k, v);
  }
  const paramNames = [...url.searchParams.keys()].sort();
  const res = await fetch(url);
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    console.log(
      JSON.stringify({
        label,
        status: res.status,
        paramNames,
        parseError: true,
        bodyChars: text.length,
      }),
    );
    return;
  }
  const err = body.error || {};
  console.log(
    JSON.stringify({
      label,
      status: res.status,
      paramNames,
      hasAccessToken: Boolean(body.access_token),
      error: {
        type: err.type ?? null,
        code: err.code ?? null,
        error_subcode: err.error_subcode ?? null,
        fbtrace_id: err.fbtrace_id ?? null,
        message: redactMessage(err.message),
      },
    }),
  );
}

async function main() {
  console.log(
    JSON.stringify({
      env: {
        META_APP_ID_set: Boolean(appId),
        META_APP_SECRET_set: Boolean(appSecret),
        META_APP_SECRET_len: appSecret.length,
        META_REDIRECT_URI_host: (() => {
          try {
            return new URL(redirectUri).host;
          } catch {
            return null;
          }
        })(),
        API_pid_note: 'see Nest process separately',
      },
    }),
  );

  if (!appId || !appSecret) {
    console.log(JSON.stringify({ fatal: 'META_APP_ID or META_APP_SECRET missing' }));
    process.exit(1);
  }

  // 1) Same param set as current Unified Login exchange (no redirect_uri), invalid code
  await probe('unified_shape_invalid_code', {
    client_id: appId,
    client_secret: appSecret,
    code: 'INVALID_PROBE_CODE_NOT_FROM_META',
  });

  // 2) Same + redirect_uri (classic manual-flow shape)
  await probe('unified_plus_redirect_uri_invalid_code', {
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code: 'INVALID_PROBE_CODE_NOT_FROM_META',
  });

  // 3) Wrong secret — detects stale/mismatched META_APP_SECRET
  await probe('wrong_secret_invalid_code', {
    client_id: appId,
    client_secret: '0'.repeat(Math.max(32, appSecret.length)),
    code: 'INVALID_PROBE_CODE_NOT_FROM_META',
  });

  // 4) Empty code
  await probe('unified_empty_code', {
    client_id: appId,
    client_secret: appSecret,
    code: '',
  });
}

main().catch((err) => {
  console.log(JSON.stringify({ fatal: String(err && err.message ? err.message : err) }));
  process.exit(1);
});
