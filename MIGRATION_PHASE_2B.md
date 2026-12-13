# KADAMEDU — MIGRATION_PHASE_2B.md

**Этап:** 2b — подключение реального Hyperdrive к `apps/api-v2`  
**Дата:** 2026-11-09  
**Hyperdrive:** `kadamedu-supa` / `580323ca373b4161915c732ae0a38c5e` / binding `HYPERDRIVE`  
**Deploy production:** не выполнялся

---

## 1. Изменённые файлы

| Файл | Изменение |
|------|-----------|
| `apps/api-v2/wrangler.jsonc` | Реальный Hyperdrive binding (id + `HYPERDRIVE`) |
| `apps/api-v2/scripts/write-dev-vars.mjs` | Тот же id в `wrangler.local.jsonc` + `localConnectionString` |
| `apps/api-v2/src/db/client.ts` | postgres.js по докам CF: `prepare: true` для Hyperdrive, `fetch_types: false`, без `ssl` на HD URL |
| `apps/api-v2/src/modules/health/routes.ts` | `GET /api/v1/health/db` → `SELECT 1 AS connected` |
| `apps/api-v2/src/modules/public/routes.ts` | `withSql` + безопасный `waitUntil` |
| `apps/api-v2/src/lib/execution.ts` | safe ExecutionContext для тестов |
| `apps/api-v2/package.json` | `dev:remote`, `prepare:local` |
| tests | health/db + withSql mocks |

Nest / web / CRM / Prisma / DNS / DATABASE_URL — **не трогались**.

---

## 2. Конфигурация binding

Формат (как в Cloudflare docs / вкладка wrangler.jsonc):

```jsonc
"hyperdrive": [
  {
    "binding": "HYPERDRIVE",
    "id": "580323ca373b4161915c732ae0a38c5e"
  }
]
```

Локальный gitignored `wrangler.local.jsonc` (генератор):

```jsonc
"hyperdrive": [
  {
    "binding": "HYPERDRIVE",
    "id": "580323ca373b4161915c732ae0a38c5e",
    "localConnectionString": "<from .dev.vars, not committed>"
  }
]
```

Клиент:

```ts
postgres(env.HYPERDRIVE.connectionString, {
  max: 5,
  fetch_types: false,
  prepare: true, // CF: не использовать prepare:false с Hyperdrive
})
```

`pg` из dashboard **не** использовался.

---

## 3. Результаты тестов (локально)

```text
npm test       → 10 passed
npm run typecheck → OK
```

---

## 4. Результат реального SQL через Hyperdrive

Команда: `wrangler dev --remote -c wrangler.jsonc`  
Binding в runtime: `env.HYPERDRIVE (580323ca373b4161915c732ae0a38c5e)` — **подключён**.

| Endpoint | HTTP | Результат |
|----------|------|-----------|
| `GET /api/v1/health` | 200 | `database: down`, `source: hyperdrive` |
| `GET /api/v1/health/db` | 503 | **query_failed** |
| `GET /api/v1/public/branches` | 500 | DB auth failure |
| `GET /api/v1/public/site` | 500 | DB auth failure |

### Точная ошибка (без секретов)

```text
password authentication failed for user "postgres"
```

**Вывод:** Worker ↔ Hyperdrive binding работает, но **origin credentials внутри Hyperdrive `kadamedu-supa` неверны** (аутентификация к Supabase отклонена для пользователя `postgres`).

Это не баг postgres.js и не проблема Nest. Нужно в Cloudflare Dashboard → Hyperdrive → `kadamedu-supa` обновить connection string на тот же валидный pooler URL, что уже работает у Nest (`DATABASE_URL`), обычно формат пользователя `postgres.<project-ref>`, не голый `postgres`.

По ограничению этапа: **Supabase schema / Nest / production DNS не менялись**. Обновление пароля/URL внутри Hyperdrive — следующий шаг с твоим ок.

Node smoke (минуя Hyperdrive) по-прежнему OK: 2 branches, 6 courses, 6 FAQ.

---

## 5. Что ещё не работает

- SQL через **реальный** Hyperdrive — blocked на auth origin
- Production deploy api-v2
- DNS `api-v2.kadamedu.site`
- Auth Bridge / CRM modules

---

## 6. Команды локального запуска

```bash
cd apps/api-v2
npm test
npm run typecheck

# Node SQL smoke (без Hyperdrive)
npm run prepare:local
npm run smoke:db
npm run smoke:public

# Реальный Hyperdrive (после исправления credentials в CF Dashboard)
npm run dev:remote
curl http://127.0.0.1:8787/api/v1/health/db
curl http://127.0.0.1:8787/api/v1/public/branches
```

---

## 7. Follow-up: новый Shared pooler password (успех)

Пользователь прислал актуальный Shared pooler password + URI parameters  
(`postgres.eiuysotrdmouhqlnpbby` @ `aws-0-ap-southeast-2.pooler.supabase.com`).

Сделано (секреты не коммитились / не печатались):

1. Локальный probe Node → OK (`activeBranches=2`)
2. Обновлён корневой `.env` `DATABASE_URL` (Nest: **session** port **5432**)
3. Hyperdrive `kadamedu-supa` обновлён на **transaction** pooler port **6543**
4. `wrangler dev --remote` + SQL через `env.HYPERDRIVE.connectionString`

### Проверка remote Hyperdrive

| Endpoint | Result |
|----------|--------|
| `GET /api/v1/health/db` | `connected: true`, `source: hyperdrive` |
| `GET /api/v1/health` | `status: ok`, `database: up` |
| `GET /api/v1/public/branches` | 200, 2 филиала (`stepnoy-4`, `karbysheva-15`) |
| `GET /api/v1/public/site` | 200, keys Nest-совместимы, 6 courses / 6 faq |
| `GET /api/v1/public/courses/mentalnaya-arifmetika` | 200, programs=1 |
| unit tests | 10/10 |

Замечание: для Worker `prepare: false` (совместимость с transaction pooler). Массивы `photos` нормализуются через `to_json` + helper.

## 8. Статус

**Этап 2b: Hyperdrive SQL работает.**  
Production deploy / DNS `api-v2` / Auth Bridge — ещё нет (по ограничениям).
