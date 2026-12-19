import { describe, expect, it } from 'vitest';
import { AppError, notFound, validationError } from '../src/lib/errors';
import { makeApp, makeEnv, request } from './helpers';

describe('error handler', () => {
  it('returns unified JSON for unknown routes', async () => {
    const app = makeApp();
    const res = await request(app, '/api/v1/nope', {}, makeEnv());
    expect(res.status).toBe(404);
    const body = (await res.json()) as {
      error: { code: string; requestId: string; details: unknown };
    };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBeTruthy();
    expect(body.error.details).toBeNull();
  });

  it('constructs AppError helpers', () => {
    expect(notFound('x')).toBeInstanceOf(AppError);
    expect(validationError('y').status).toBe(400);
  });
});
