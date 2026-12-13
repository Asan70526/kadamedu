import fs from 'node:fs';

const HYPERDRIVE_ID = '580323ca373b4161915c732ae0a38c5e';
const HYPERDRIVE_NAME = 'kadamedu-supa';

const rootEnv = fs.readFileSync(new URL('../../../.env', import.meta.url), 'utf8');
const match = rootEnv.match(/^DATABASE_URL=(.*)$/m);
if (!match) throw new Error('DATABASE_URL not found in root .env');

const raw = match[1].trim().replace(/^["']|["']$/g, '');
const url = new URL(raw);
const sslmode = url.searchParams.get('sslmode') || 'require';
const port = url.port || '5432';
const path = url.pathname || '/postgres';
const clean = `postgresql://${url.username}:${url.password}@${url.hostname}:${port}${path}?sslmode=${sslmode}`;
const workerPort = process.env.API_V2_POOLER_PORT || '5432';
const cleanWorker = `postgresql://${url.username}:${url.password}@${url.hostname}:${workerPort}${path}?sslmode=${sslmode}`;

fs.writeFileSync(
  new URL('../.dev.vars', import.meta.url),
  `# Local only — gitignored.\nLOCAL_DATABASE_URL=${clean}\nLOCAL_DATABASE_URL_WORKER=${cleanWorker}\n`,
);

// Local wrangler config: real Hyperdrive id + localConnectionString for offline/local TCP via Miniflare.
const wranglerLocal = {
  $schema: 'node_modules/wrangler/config-schema.json',
  name: 'kadamedu-api-v2',
  main: 'src/index.ts',
  compatibility_date: '2026-10-12',
  compatibility_flags: ['nodejs_compat'],
  workers_dev: true,
  vars: {
    ENVIRONMENT: 'development',
    CORS_ORIGINS:
      'http://localhost:3000,http://localhost:3001,https://kadamedu.site,https://crm.kadamedu.site',
    API_V2_PUBLIC_URL: 'http://127.0.0.1:8787',
    WEB_PUBLIC_URL: 'https://kadamedu.site',
    CRM_PUBLIC_URL: 'https://crm.kadamedu.site',
    SUPABASE_URL: 'https://eiuysotrdmouhqlnpbby.supabase.co',
    SUPABASE_JWKS_URL:
      'https://eiuysotrdmouhqlnpbby.supabase.co/auth/v1/.well-known/jwks.json',
    SUPABASE_JWT_AUD: 'authenticated',
    MAX_UPLOAD_MB: '15',
  },
  hyperdrive: [
    {
      binding: 'HYPERDRIVE',
      id: HYPERDRIVE_ID,
      localConnectionString: cleanWorker,
    },
  ],
  durable_objects: {
    bindings: [{ name: 'REALTIME', class_name: 'RealtimeDurableObject' }],
  },
  migrations: [
    { tag: 'v1-realtime', new_sqlite_classes: ['RealtimeDurableObject'] },
  ],
  observability: { enabled: true },
};

fs.writeFileSync(
  new URL('../wrangler.local.jsonc', import.meta.url),
  `${JSON.stringify(wranglerLocal, null, 2)}\n`,
);

console.log(
  JSON.stringify({
    ok: true,
    hyperdrive: { name: HYPERDRIVE_NAME, id: HYPERDRIVE_ID, binding: 'HYPERDRIVE' },
    hostname: url.hostname,
    port,
    path,
    sslmode,
    wrote: ['.dev.vars', 'wrangler.local.jsonc'],
  }),
);
