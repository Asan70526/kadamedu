import type { App } from '../src/app';
import { createApp } from '../src/app';

export function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ENVIRONMENT: 'test',
    CORS_ORIGINS: 'http://localhost:3000,https://kadamedu.site',
    API_V2_PUBLIC_URL: 'http://127.0.0.1:8787',
    WEB_PUBLIC_URL: 'https://kadamedu.site',
    CRM_PUBLIC_URL: 'https://crm.kadamedu.site',
    ...overrides,
  };
}

export function makeApp(): App {
  return createApp();
}

export async function request(
  app: App,
  path: string,
  init: RequestInit = {},
  env: Env = makeEnv(),
) {
  return app.request(path, init, env);
}
