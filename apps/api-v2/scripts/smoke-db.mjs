import fs from 'node:fs';
import postgres from 'postgres';

const raw = fs.readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8');
const match = raw.match(/^LOCAL_DATABASE_URL=(.*)$/m);
if (!match) throw new Error('LOCAL_DATABASE_URL missing');
const url = match[1].trim();
const host = new URL(url).hostname;

const sql = postgres(url, {
  max: 1,
  prepare: false,
  fetch_types: false,
  connect_timeout: 10,
  idle_timeout: 5,
  ssl: 'require',
});

try {
  const started = Date.now();
  await sql`SELECT 1 AS ok`;
  const branches = await sql`SELECT count(*)::int AS n FROM branches WHERE "isActive" = true`;
  console.log(
    JSON.stringify({
      ok: true,
      host,
      pingMs: Date.now() - started,
      activeBranches: branches[0]?.n ?? null,
    }),
  );
} catch (error) {
  console.log(
    JSON.stringify({
      ok: false,
      host,
      name: error?.name,
      code: error?.code,
      message: String(error?.message || error).slice(0, 200),
    }),
  );
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
