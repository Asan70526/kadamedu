import { describe, expect, it } from 'vitest';
import { makeApp, makeEnv, request } from './helpers';

describe('GET /api/v1/health', () => {
  it('returns ok without database binding', async () => {
    const app = makeApp();
    const res = await request(app, '/api/v1/health', {}, makeEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Request-Id')).toBeTruthy();

    const body = (await res.json()) as {
      status: string;
      database: string;
      service: string;
    };
    expect(body.status).toBe('ok');
    expect(body.database).toBe('unconfigured');
    expect(body.service).toBe('kadamedu-api-v2');
    expect((body as { source?: string }).source).toBe('none');
  });

  it('GET /api/v1/health/db returns 503 when unconfigured', async () => {
    const app = makeApp();
    const res = await request(app, '/api/v1/health/db', {}, makeEnv());
    expect(res.status).toBe(503);
    const body = (await res.json()) as { connected: boolean; source: string };
    expect(body.connected).toBe(false);
    expect(body.source).toBe('none');
  });

  it('echoes incoming X-Request-Id', async () => {
    const app = makeApp();
    const res = await request(
      app,
      '/api/v1/health',
      { headers: { 'X-Request-Id': 'test-req-1' } },
      makeEnv(),
    );
    expect(res.headers.get('X-Request-Id')).toBe('test-req-1');
  });
});
