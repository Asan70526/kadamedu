# KADAMEDU — MIGRATION_PHASE_2A.md

**Этап:** 2a — scaffold Worker API (`apps/api-v2`)  
**Дата:** 2026-11-09  
**Статус:** локальный код готов; **production deploy / DNS / Hyperdrive / Auth Bridge — не выполнялись**

База: [MIGRATION_PHASE_1.md](./MIGRATION_PHASE_1.md)

---

## 1. Созданные файлы

```text
apps/api-v2/
  package.json
  tsconfig.json
  wrangler.jsonc
  vitest.config.ts
  cloudflare-env.d.ts
  .gitignore
  .dev.vars.example
  src/
    index.ts
    app.ts
    env.ts
    db/client.ts
    lib/errors.ts
    lib/logger.ts
    lib/validate.ts
    middleware/cors.ts
    middleware/error.ts
    middleware/request-id.ts
    modules/health/routes.ts
    modules/public/routes.ts
    modules/public/queries.ts
  test/
    helpers.ts
    health.test.ts
    public.contract.test.ts
    errors.test.ts
MIGRATION_PHASE_2A.md
```

NestJS, web/CRM wrangler, `DATABASE_URL`, Prisma schema и production DNS **не изменялись**.

---

## 2. Установленные зависимости

Workspace `@kadamedu/api-v2`:

| Пакет | Версия (resolved) | Назначение |
|-------|-------------------|------------|
| `hono` | 4.13.17 | HTTP router |
| `postgres` | 3.4.9 | postgres.js + Hyperdrive-ready |
| `zod` | 4.6.7 | валидация slug |
| `@kadamedu/shared` | workspace | готовность к общим схемам |
| `wrangler` | 4.158.0 | local dev |
| `vitest` | 3.2.7 | tests |
| `typescript` | 5.9.3 | typecheck |
| `@cloudflare/workers-types` | latest installed | Env types |

**Не установлен:** `jose` (Auth Bridge на 2a не нужен).

---

## 3. Реализованные endpoints

| Method | Path | Поведение без DB | С DB (`LOCAL_DATABASE_URL` / Hyperdrive) |
|--------|------|------------------|------------------------------------------|
| GET | `/api/v1/health` | **200** `{ status: ok, database: unconfigured }` | `database: up\|down` |
| GET | `/api/v1/public/site` | **503** SERVICE_UNAVAILABLE | Nest-совместимые ключи `settings,branches,courses,teachers,testimonials,faq` |
| GET | `/api/v1/public/courses/:slug` | 503 / 400 invalid slug | course + programs + teachers |
| GET | `/api/v1/public/branches` | 503 | active branches array |
| GET | `/api/v1/public/branches/:slug` | 503 / 404 | public branch |

Инфраструктура:

- CORS allowlist из `CORS_ORIGINS`
- `X-Request-Id` (echo / generate)
- единый JSON error `{ error: { code, message, requestId, details } }`
- Cache-Control на public GET как у Nest
- SQL параметризованный через postgres.js

Hyperdrive: **заглушка** в `wrangler.jsonc` (закомментированный пример). Binding не создавался.

---

## 4. Результаты тестов

```text
npm run typecheck  → OK
npm test           → 9 passed (3 files)
```

| Suite | Tests |
|-------|-------|
| `health.test.ts` | health без DB; request-id echo |
| `public.contract.test.ts` | shape `/public/site`; slug validation; branches array; 404; 503 без DB |
| `errors.test.ts` | 404 unknown route; AppError helpers |

Локальный smoke (`wrangler dev` → `http://127.0.0.1:8787`):

- `GET /api/v1/health` → `status=ok`, `database=unconfigured`
- `GET /api/v1/public/site` → `503` (ожидаемо без `.dev.vars`)

---

## 5. Локальная БД (сделано агентом)

Скрипт `apps/api-v2/scripts/write-dev-vars.mjs` создаёт gitignored:

- `.dev.vars` — `LOCAL_DATABASE_URL` (из корневого `.env`, без Prisma-only query params)
- `wrangler.local.jsonc` — Hyperdrive **local stub** (`id=0000…`, `localConnectionString`)

Проверено через Node (живой Supabase pooler):

| Check | Result |
|-------|--------|
| `npm run smoke:db` | OK, activeBranches=2 |
| `npm run smoke:public` | OK: settings `singleton`, 2 branches (`stepnoy-4`, `karbysheva-15`), 6 courses, 6 FAQ |
| unit/contract tests | 9/9 |

**Ограничение wrangler/workerd на Windows:** прямой TCP из isolate к pooler зависает; локальный Hyperdrive stub с placeholder id даёт `internal error` Cloudflare. Полноценный `GET /public/*` через `wrangler dev` заработает после **реального** Hyperdrive (отдельное разрешение). До этого SQL-слой валидируем Node smoke + unit tests.

## 6. Что ещё не сделано

- Нет Hyperdrive в Cloudflare production/staging
- Нет Auth Bridge / `jose` / `supabase_auth_id`
- Нет webhooks, CRM modules, Storage, Realtime
- Нет production deploy / DNS `api-v2.kadamedu.site`
- Сайт и CRM **по-прежнему** ходят на Nest / текущие API URL
- `jose` не ставили (намеренно)

---

## 7. Локальный запуск

```bash
cd apps/api-v2

# создаёт .dev.vars + wrangler.local.jsonc из корневого DATABASE_URL
node scripts/write-dev-vars.mjs
npm run smoke:db
npm run smoke:public

# Worker без ожидания production Hyperdrive:
npm run dev:nodb
# health → database: unconfigured

# после создания настоящего Hyperdrive (отдельный ок):
# npm run dev
```

Тесты:

```bash
cd apps/api-v2
npm test
npm run typecheck
```

---

## 8. Ограничения — соблюдены

| Ограничение | Статус |
|-------------|--------|
| Не менять NestJS | OK |
| Не менять API URL web/CRM | OK |
| Не менять DATABASE_URL | OK |
| Не Prisma migrate / DDL / RLS | OK |
| Не Auth Bridge / supabase_auth_id | OK |
| Не production secrets / Hyperdrive / DNS / deploy | OK |

---

## 9. Предлагаемый следующий шаг (2b / 2c)

После твоего разрешения:

1. (опционально) локальный `.dev.vars` + сверка JSON с Nest `/public/*`
2. Создание Hyperdrive + staging deploy `kadamedu-api-v2` на `api-v2.kadamedu.site` (**отдельный ок**)
3. Этап Auth Bridge + DDL `supabase_auth_id` (**отдельный ок**)

**Остановка здесь. Production deployment не выполнялся.**
