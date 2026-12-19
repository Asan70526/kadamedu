import { describe, expect, it, vi, beforeEach } from 'vitest';
import { makeApp, makeEnv, request } from './helpers';

const mocks = vi.hoisted(() => ({
  withSql: vi.fn(),
  getPublicSite: vi.fn(),
  getPublicCourseBySlug: vi.fn(),
  listPublicBranches: vi.fn(),
  getPublicBranchBySlug: vi.fn(),
}));

vi.mock('../src/db/client', async () => {
  const actual = await vi.importActual<typeof import('../src/db/client')>('../src/db/client');
  return {
    ...actual,
    withSql: mocks.withSql,
  };
});

vi.mock('../src/modules/public/queries', async () => {
  const actual = await vi.importActual<typeof import('../src/modules/public/queries')>(
    '../src/modules/public/queries',
  );
  return {
    ...actual,
    getPublicSite: mocks.getPublicSite,
    getPublicCourseBySlug: mocks.getPublicCourseBySlug,
    listPublicBranches: mocks.listPublicBranches,
    getPublicBranchBySlug: mocks.getPublicBranchBySlug,
  };
});

describe('public endpoints (contract shape)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.withSql.mockImplementation(async (_env: Env, _wait: unknown, run: (sql: unknown) => Promise<unknown>) =>
      run({}),
    );
  });

  it('GET /api/v1/public/site returns Nest-compatible keys', async () => {
    mocks.getPublicSite.mockResolvedValue({
      settings: { id: 'singleton', orgName: 'KADAMEDU' },
      branches: [],
      courses: [],
      teachers: [],
      testimonials: [],
      faq: [],
    });

    const app = makeApp();
    const res = await request(app, '/api/v1/public/site', {}, makeEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('public');

    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      ['branches', 'courses', 'faq', 'settings', 'teachers', 'testimonials'].sort(),
    );
  });

  it('caches successful public responses without extending the browser TTL on hits', async () => {
    const previousCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
    const entries = new Map<string, Response>();
    const edgeCache = {
      match: vi.fn(async (key: Request) => entries.get(key.url)?.clone()),
      put: vi.fn(async (key: Request, response: Response) => {
        entries.set(key.url, response.clone());
      }),
      delete: vi.fn(async (key: Request) => entries.delete(key.url)),
    };
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: { default: edgeCache },
    });

    try {
      mocks.getPublicSite.mockResolvedValue({
        settings: { id: 'singleton', orgName: 'KADAMEDU' },
        branches: [],
        courses: [],
        teachers: [],
        testimonials: [],
        faq: [],
      });
      const app = makeApp();
      const env = makeEnv();
      const first = await request(app, '/api/v1/public/site', {}, env);
      const second = await request(app, '/api/v1/public/site', {}, env);

      expect(first.headers.get('X-Worker-Cache')).toBe('MISS');
      expect(second.headers.get('X-Worker-Cache')).toBe('HIT');
      expect(second.headers.get('Cache-Control')).toBe(
        'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
      );
      expect(second.headers.get('X-Worker-Cache-Stored-At')).toBeNull();
      expect(mocks.getPublicSite).toHaveBeenCalledTimes(1);

      const entry = entries.values().next().value as Response | undefined;
      entry?.headers.set('X-Worker-Cache-Stored-At', '1');
      const expired = await request(app, '/api/v1/public/site', {}, env);
      expect(expired.headers.get('X-Worker-Cache')).toBe('MISS');
      expect(edgeCache.delete).toHaveBeenCalledTimes(1);
      expect(mocks.getPublicSite).toHaveBeenCalledTimes(2);
    } finally {
      if (previousCaches) Object.defineProperty(globalThis, 'caches', previousCaches);
      else Reflect.deleteProperty(globalThis, 'caches');
    }
  });

  it('GET /api/v1/public/courses/:slug validates slug', async () => {
    const app = makeApp();
    const res = await request(app, '/api/v1/public/courses/bad slug!', {}, makeEnv());
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('VALIDATION');
  });

  it('GET /api/v1/public/branches returns array payload', async () => {
    mocks.listPublicBranches.mockResolvedValue([
      {
        id: 'b1',
        name: 'Main',
        slug: 'main',
        city: 'Almaty',
        address: '',
        phone: '',
        email: '',
        whatsapp: '',
        workHours: '',
        mapEmbedUrl: null,
        routeUrl: null,
        lat: null,
        lng: null,
        photos: [],
        sortOrder: 0,
      },
    ]);

    const app = makeApp();
    const res = await request(app, '/api/v1/public/branches', {}, makeEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as unknown[];
    expect(Array.isArray(body)).toBe(true);
    expect(body[0]).toMatchObject({ slug: 'main', name: 'Main' });
  });

  it('GET /api/v1/public/branches/:slug returns 404 via AppError path', async () => {
    const { notFound } = await import('../src/lib/errors');
    mocks.getPublicBranchBySlug.mockRejectedValue(notFound('Филиал не найден'));

    const app = makeApp();
    const res = await request(app, '/api/v1/public/branches/missing', {}, makeEnv());
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.message).toBe('Филиал не найден');
  });

  it('GET /api/v1/public/site without DB config returns 503', async () => {
    const { serviceUnavailable } = await import('../src/lib/errors');
    mocks.withSql.mockImplementation(async () => {
      throw serviceUnavailable('База данных недоступна');
    });

    const app = makeApp();
    const res = await request(app, '/api/v1/public/site', {}, makeEnv());
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('SERVICE_UNAVAILABLE');
  });
});
