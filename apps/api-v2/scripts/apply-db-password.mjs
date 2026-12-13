import fs from 'node:fs';
import postgres from 'postgres';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HYPERDRIVE_ID = '580323ca373b4161915c732ae0a38c5e';
const appDir = fileURLToPath(new URL('..', import.meta.url));
const rootEnvPath = fileURLToPath(new URL('../../../.env', import.meta.url));

const password = process.env.SUPABASE_DB_PASSWORD;
if (!password) {
  console.log(JSON.stringify({ ok: false, reason: 'missing SUPABASE_DB_PASSWORD' }));
  process.exit(1);
}

const encoded = encodeURIComponent(password);
// Hyperdrive + Workers: prefer Supabase transaction pooler (:6543).
const port = process.env.SUPABASE_POOLER_PORT || '6543';
const connectionString = `postgresql://postgres.eiuysotrdmouhqlnpbby:${encoded}@aws-0-ap-southeast-2.pooler.supabase.com:${port}/postgres?sslmode=require`;

// 1) Probe
const sql = postgres(connectionString, {
  max: 1,
  prepare: false,
  fetch_types: false,
  connect_timeout: 15,
  ssl: 'require',
});
try {
  await sql`SELECT 1 AS ok`;
  const branches = await sql`SELECT count(*)::int AS n FROM branches WHERE "isActive" = true`;
  console.log(JSON.stringify({ probe: true, activeBranches: branches[0]?.n ?? null }));
} catch (error) {
  console.log(
    JSON.stringify({
      probe: false,
      code: error?.code,
      message: String(error?.message || error).slice(0, 160),
    }),
  );
  process.exitCode = 1;
  await sql.end({ timeout: 2 }).catch(() => undefined);
  process.exit(1);
} finally {
  await sql.end({ timeout: 2 }).catch(() => undefined);
}

// 2) Update root .env DATABASE_URL (keep other keys)
let envText = fs.readFileSync(rootEnvPath, 'utf8');
if (!/^DATABASE_URL=/m.test(envText)) {
  envText += `\nDATABASE_URL="${connectionString}"\n`;
} else {
  envText = envText.replace(/^DATABASE_URL=.*$/m, `DATABASE_URL="${connectionString}"`);
}
fs.writeFileSync(rootEnvPath, envText);
console.log(JSON.stringify({ envUpdated: true, key: 'DATABASE_URL' }));

// 3) Update Hyperdrive origin
const update = spawnSync(
  'npx',
  ['wrangler', 'hyperdrive', 'update', HYPERDRIVE_ID, '--connection-string', connectionString],
  { cwd: appDir, encoding: 'utf8', shell: true },
);
const out = `${update.stdout || ''}\n${update.stderr || ''}`.replace(
  /postgresql:\/\/[^\s"']+/gi,
  'postgresql://***',
);
console.log(out.trim());
console.log(JSON.stringify({ hyperdriveUpdate: update.status === 0, exitCode: update.status }));
process.exit(update.status ?? 1);
