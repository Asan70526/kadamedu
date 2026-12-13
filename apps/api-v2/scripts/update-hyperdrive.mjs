import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HYPERDRIVE_ID = '580323ca373b4161915c732ae0a38c5e';
const appDir = fileURLToPath(new URL('..', import.meta.url));

const env = fs.readFileSync(new URL('../../../.env', import.meta.url), 'utf8');
const match = env.match(/^DATABASE_URL=(.*)$/m);
if (!match) throw new Error('DATABASE_URL missing');

const raw = match[1].trim().replace(/^["']|["']$/g, '');
const url = new URL(raw);
const sslmode = url.searchParams.get('sslmode') || 'require';
const port = url.port || '5432';
const dbPath = url.pathname || '/postgres';
// Prefer the Nest-proven pooler URL (works via Node smoke).
const connectionString = `postgresql://${url.username}:${url.password}@${url.hostname}:${port}${dbPath}?sslmode=${sslmode}`;

const result = spawnSync(
  'npx',
  ['wrangler', 'hyperdrive', 'update', HYPERDRIVE_ID, '--connection-string', connectionString],
  {
    cwd: appDir,
    encoding: 'utf8',
    shell: true,
  },
);

const combined = `${result.stdout || ''}\n${result.stderr || ''}`;
// Redact any accidental connection string echoes
const redacted = combined
  .replace(/postgresql:\/\/[^\s"']+/gi, 'postgresql://***')
  .replace(/postgres:\/\/[^\s"']+/gi, 'postgres://***');

console.log(redacted.trim());
console.log(
  JSON.stringify({
    ok: result.status === 0,
    exitCode: result.status,
    hyperdriveId: HYPERDRIVE_ID,
    originHost: url.hostname,
    originPort: port,
    originUser: url.username,
    originDatabase: dbPath.replace(/^\//, '') || 'postgres',
  }),
);
process.exit(result.status ?? 1);
