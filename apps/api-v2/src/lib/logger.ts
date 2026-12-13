const REDACT_KEYS = new Set([
  'authorization',
  'cookie',
  'password',
  'token',
  'secret',
  'apikey',
  'api_key',
]);

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = REDACT_KEYS.has(key.toLowerCase()) ? '[Redacted]' : redact(nested);
    }
    return out;
  }
  return value;
}

export function logInfo(message: string, fields: Record<string, unknown> = {}): void {
  console.log(
    JSON.stringify({ level: 'info', message, ...(redact(fields) as Record<string, unknown>) }),
  );
}

export function logError(message: string, fields: Record<string, unknown> = {}): void {
  console.error(
    JSON.stringify({ level: 'error', message, ...(redact(fields) as Record<string, unknown>) }),
  );
}
