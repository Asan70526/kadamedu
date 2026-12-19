import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const rootEnvPath = fileURLToPath(new URL('../../../.env', import.meta.url));
let text = fs.readFileSync(rootEnvPath, 'utf8');
const match = text.match(/^DATABASE_URL=(.*)$/m);
if (!match) throw new Error('DATABASE_URL missing');
const raw = match[1].trim().replace(/^["']|["']$/g, '');
const url = new URL(raw);
const encoded = encodeURIComponent(url.password);
const clean = `postgresql://${url.username}:${encoded}@${url.hostname}:5432${url.pathname || '/postgres'}?sslmode=require`;
text = text.replace(/^DATABASE_URL=.*$/m, `DATABASE_URL="${clean}"`);
fs.writeFileSync(rootEnvPath, text);
console.log(JSON.stringify({ ok: true, host: url.hostname, port: 5432, user: url.username }));
