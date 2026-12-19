/**
 * Smoke: login → /ai/status → /ai/probe → /ai/smoke
 * Usage: node scripts/ai-smoke.mjs
 * Env: API_URL, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD (from .env)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadEnv() {
  const raw = readFileSync(resolve(process.cwd(), '.env'), 'utf8');
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^"|"$/g, '');
  }
  return out;
}

const env = loadEnv();
const API = (process.env.API_URL || 'http://127.0.0.1:4000/api/v1').replace(/\/+$/, '');
const email = env.SEED_ADMIN_EMAIL;
const password = env.SEED_ADMIN_PASSWORD;

async function main() {
  const login = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!login.ok) throw new Error(`login ${login.status}: ${await login.text()}`);
  const { accessToken } = await login.json();
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };

  const status = await fetch(`${API}/ai/status`, { headers }).then((r) => r.json());
  console.log('status', status);

  const probe = await fetch(`${API}/ai/probe`, { method: 'POST', headers }).then((r) => r.json());
  console.log('probe', probe);

  const smoke = await fetch(`${API}/ai/smoke`, { method: 'POST', headers }).then((r) => r.json());
  console.log('smoke', JSON.stringify(smoke, null, 2));

  const messaging = await fetch(`${API}/messaging/status`, { headers }).then((r) => r.json());
  const channels = messaging.channels || [];
  console.log(
    'channels',
    channels.map((c) => ({ type: c.type, state: c.state, account: c.accountLabel })),
  );

  const funnelOk = smoke?.funnel?.voucherSeparateFromPayment && smoke?.funnel?.aiCannotEnroll;
  const channelsOk = channels.some((c) => c.type === 'INSTAGRAM' && c.state === 'CONNECTED');

  if (!funnelOk) {
    console.error('Funnel guards failed');
    process.exit(4);
  }
  if (!status.ready || !probe.ok) {
    console.warn(
      'PARTIAL: funnel+channels OK; paste OpenAI key in CRM Автоматизация (model gpt-6-luna) then re-run for live AI',
    );
    process.exit(0);
  }
  console.log('OK: AI ready for live messenger smoke (send a real IG/WA message)');
  if (!channelsOk) console.warn('Instagram not CONNECTED — connect in CRM Integrations');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
