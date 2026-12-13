# KADAMEDU — MIGRATION_PHASE_1.md

**Этап:** 1 — подготовка и проектирование  
**Дата:** 2026-11-09  
**Статус:** DESIGN ONLY (код Nest / PostgreSQL / production / домены не изменялись)  
**Базовый аудит:** [MIGRATION_AUDIT.md](./MIGRATION_AUDIT.md)

## Принятые решения (зафиксировано)

| # | Решение |
|---|---------|
| 1 | WhatsApp → официальный WhatsApp Cloud API |
| 2 | Telegram → Telegram Bot API |
| 3 | Auth Bridge с сохранением CRM `User.id` (cuid) |
| 4 | БД = существующая Supabase PostgreSQL |
| 5 | Worker → PostgreSQL через Cloudflare Hyperdrive + `postgres.js` |
| 6 | Новый API host = `api-v2.kadamedu.site` |
| 7 | Файлы → Supabase Storage |
| 8 | Realtime → Supabase Realtime Broadcast |
| 9 | Green-API / Wazzup не удалять |
| 10 | NestJS работает до полного cutover |

---

## 0. Проверка окружения (Шаг 1)

### 0.1 Структура monorepo

```text
c:\project
  apps/
    api/          NestJS (оставляем)
    web/          OpenNext → kadamedu-web
    crm/          OpenNext → kadamedu-crm
    uploads/      (каталог присутствует; не Worker API)
  packages/
    database/     Prisma 6.19.3
    shared/       enums, permissions, zod schemas
  MIGRATION_AUDIT.md
  MIGRATION_PHASE_1.md   ← этот документ
```

**Нового приложения `apps/api-v2` пока нет** — создаётся на Этапе 2 после согласования этого дизайна.

### 0.2 Существующие Cloudflare Workers

| Worker | Конфиг | `compatibility_date` | Флаги |
|--------|--------|----------------------|-------|
| `kadamedu-web` | `apps/web/wrangler.jsonc` | `2026-10-12` | `nodejs_compat`, `global_fetch_strictly_public` |
| `kadamedu-crm` | `apps/crm/wrangler.jsonc` | `2026-10-12` | то же + `run_worker_first: ["/api/*"]` |

Оба — OpenNext wrappers, не REST API.  
**Hyperdrive bindings отсутствуют.**  
Публичные API URL в wrangler всё ещё указывают на interim tunnel (`trycloudflare`) — **не трогаем** на Этапе 1.

### 0.3 Версии

| Компонент | Версия |
|-----------|--------|
| Node (локально) | v26.13.0 (engines: `>=22.12.0`) |
| npm | 11.20.0 |
| TypeScript (root) | 5.9.3 |
| Prisma / `@prisma/client` | 6.19.3 |
| NestJS `@nestjs/common` | 12.3.2 |
| Wrangler (web) | ^4.158.0 (npm latest 4.158.0) |
| OpenNext CF | ^1.20.16 |

### 0.4 Доступность пакетов для api-v2 (npm registry)

| Пакет | Latest (проверено) | Назначение |
|-------|--------------------|------------|
| `wrangler` | 4.158.0 | deploy / local |
| `hono` | 4.13.17 | HTTP router |
| `postgres` | 4.1.0 | postgres.js + Hyperdrive |
| `zod` | 4.6.7 | валидация (уже в monorepo) |
| `jose` | 6.2.16 | проверка Supabase JWT (JWKS) |

**Не устанавливаем на Этапе 1.** Установка — только после ок на Этап 2.

### 0.5 Переменные окружения (только имена)

Присутствуют в локальном `.env` (значения не публикуются):

`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`, `JWT_*`, `ENCRYPTION_KEY`, `API_PUBLIC_URL`, `CORS_ORIGINS`, `META_*`, `TELEGRAM_*`, `AI_*`, `UPLOADS_DIR`, seed emails/passwords, Turnstile, messaging dirs.

`.env` / `.env.*` в `.gitignore` — ок.

### 0.6 Вывод проверки

Окружение готово к проектированию `apps/api-v2`. Блокеров для дизайна нет.  
Блокеры для реализации Этапа 2 (вне кода): создание Hyperdrive connection в CF dashboard, DNS `api-v2`, Secrets — **только с разрешения**, не на этом шаге.

---

## 1. Структура Worker `apps/api-v2`

### 1.1 Предлагаемое дерево

```text
apps/api-v2/
  package.json                 # @kadamedu/api-v2
  tsconfig.json
  wrangler.jsonc               # name: kadamedu-api-v2
  src/
    index.ts                   # Hono app export default
    env.ts                     # Env typings (Hyperdrive, secrets, vars)
    middleware/
      cors.ts
      request-id.ts
      auth.ts                  # Auth Bridge
      require-permission.ts
      error.ts
    db/
      client.ts                # postgres.js via env.HYPERDRIVE.connectionString
      sql.ts                   # typed helpers / queries by module
    auth/
      jwks.ts                  # jose createRemoteJWKSet(SUPABASE_JWKS_URL)
      bridge.ts                # supabase sub → users.cuid
      permissions.ts           # re-export / mirror @kadamedu/shared can()
    modules/
      health/
      public/                  # site, branches, leads intake
      auth/                    # me, bridge status (не Nest login clone)
      webhooks/                # meta ig, wa cloud, telegram bot
      # later: leads, clients, conversations, ...
    lib/
      errors.ts                # AppError, map to JSON
      logger.ts
      validate.ts              # zod parse helper
  test/
    unit/
    contract/                  # golden vs Nest for public routes
```

### 1.2 Маршрутизация (Hono)

| Method | Path | Модуль | Auth |
|--------|------|--------|------|
| GET | `/api/v1/health` | health | public |
| GET | `/api/v1/public/site` | public | public |
| GET | `/api/v1/public/courses/:slug` | public | public |
| GET | `/api/v1/public/branches` | public | public |
| GET | `/api/v1/public/branches/:slug` | public | public |
| POST | `/api/v1/public/leads` | public | public + throttle |
| GET | `/api/v1/auth/me` | auth | Auth Bridge |
| POST | `/api/v1/webhooks/meta/instagram` | webhooks | signature |
| GET | `/api/v1/webhooks/meta/instagram` | webhooks | verify token |
| POST | `/api/v1/webhooks/whatsapp` | webhooks | Meta HMAC |
| GET | `/api/v1/webhooks/whatsapp` | webhooks | verify |
| POST | `/api/v1/webhooks/telegram` | webhooks | bot secret header |

Prefix **`/api/v1`** сохраняем для совместимости с CRM/web клиентами при поэтапном переключении.

Остальные Nest endpoints — **не реализуем** на Этапе 1–2; добавляем модулями после public/auth.

### 1.3 Обработка ошибок

Единый JSON:

```json
{
  "error": {
    "code": "UNAUTHORIZED" | "FORBIDDEN" | "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "INTERNAL",
    "message": "человекочитаемо",
    "requestId": "uuid",
    "details": null
  }
}
```

- `AppError` → HTTP 4xx  
- неизвестные → 500, без stack в ответе  
- `onError` в Hono + middleware `request-id`

Совместимость с Nest `AllExceptionsFilter` — по возможности близкие `message`; полный parity не обязателен на v2 public.

### 1.4 CORS

- Origins из `CORS_ORIGINS` (vars) + явные `https://kadamedu.site`, `https://crm.kadamedu.site`, CRM workers.dev при необходимости.
- Methods: GET, POST, PATCH, PUT, DELETE, OPTIONS  
- Headers: `Authorization`, `Content-Type`, `X-Request-Id`  
- Credentials: только если понадобятся cookies; для Bearer — `credentials` не обязательны.

### 1.5 Валидация

- Zod schemas: переиспользовать `@kadamedu/shared` где есть (`loginSchema` и т.д. для будущих модулей; public leads schema).
- Helper `parseBody(schema, raw)` → 400 VALIDATION.
- Path/query params — отдельные маленькие schemas.

### 1.6 PostgreSQL через Hyperdrive + postgres.js

```text
Cloudflare Worker
  env.HYPERDRIVE.connectionString
       │
       ▼
  postgres(connectionString, { max: 5, fetch_types: false, prepare: false })
       │
       ▼
  Supabase PostgreSQL (существующая schema public)
```

Правила:

- **Один** short-lived client per isolate / request-friendly pattern (Cloudflare docs: use Hyperdrive binding).
- SQL только параметризованный (`sql` tagged template).
- Enums PG читать как string → map к `@kadamedu/shared` Role и т.д.
- `Decimal` — читать как string, не float.
- **Prisma в Worker не используем** (решение Этапа 0).
- Nest продолжает свой `DATABASE_URL` без изменений.

### 1.7 Секреты и логирование

- Secrets: `wrangler secret put` / dashboard — **не** в `vars`, **не** в git.
- Vars: только non-secret (CORS, public URLs, feature flags).
- Logger: structured JSON в `console` → CF Workers observability; redact `authorization`, cookies, tokens, password fields (как в Nest pino redact).

### 1.8 Webhooks

| Provider | Verify | Idempotency |
|----------|--------|-------------|
| Meta IG / WA | `X-Hub-Signature-256` + app secret; GET hub challenge | insert `webhook_events` unique (provider, externalId) |
| Telegram | `X-Telegram-Bot-Api-Secret-Token` | same table |

Green-API / Wazzup: код Nest **не удалять**; Worker routes для них — позже или defer.

---

## 2. Необходимые зависимости (Этап 2+, не ставить сейчас)

```json
{
  "name": "@kadamedu/api-v2",
  "private": true,
  "dependencies": {
    "@kadamedu/shared": "*",
    "hono": "^4.13.0",
    "jose": "^6.2.0",
    "postgres": "^3.4.0 || ^4.1.0",
    "zod": "^4.6.0"
  },
  "devDependencies": {
    "@cloudflare/workers-types": "...",
    "typescript": "5.9.3",
    "wrangler": "^4.158.0",
    "vitest": "..."
  }
}
```

Опционально позже: `@supabase/supabase-js` **только** для Storage signed URL / Admin link users — не для основной CRM SQL.

---

## 3. Схема подключения PostgreSQL

```mermaid
flowchart LR
  apiV2[kadamedu_api_v2_Worker]
  hd[Hyperdrive]
  pooler[Supabase_pooler]
  pg[(PostgreSQL_public)]
  nest[NestJS_Prisma]
  dbUrl[DATABASE_URL_unchanged]

  apiV2 --> hd
  hd --> pooler
  pooler --> pg
  nest --> dbUrl
  dbUrl --> pooler
```

| Параметр | Значение |
|----------|----------|
| Binding name | `HYPERDRIVE` |
| Origin DB | тот же Supabase project, что и сейчас |
| Nest `DATABASE_URL` | **не менять** |
| Migrations | **не запускать** на Этапе 1–2 без отдельного ок |
| Schema change для Auth Bridge | отдельное согласование (nullable `supabase_auth_id`) — см. §4 |

**Важно:** добавление колонки `supabase_auth_id` — это DDL. На Этапе 1 только проектируем; apply — только после явного разрешения (не в этом шаге).

---

## 4. Схема Auth Bridge

### 4.1 Цели

- Сохранить `users.id` (cuid) как PK CRM.
- Не дублировать пользователей.
- Не делать массовый password reset.
- Сохранить Role + 33 permissions через `@kadamedu/shared` `can()` / `ROLE_PERMISSIONS`.
- Не допустить обхода: permission check на каждом protected route; роль **только из PostgreSQL `users.role`**, не из произвольных JWT claims клиента.

### 4.2 Поток запроса (целевой)

```text
CRM/Web
  Authorization: Bearer <Supabase access_token>
       │
       ▼
Worker auth middleware
  1) jose.jwtVerify(token, JWKS, { issuer, audience })
  2) sub = auth.users UUID
  3) SELECT id, email, role, branch_id, is_active, ...
       FROM users WHERE supabase_auth_id = $sub
       OR (supabase_auth_id IS NULL AND lower(email) = lower(jwt.email))  -- link-on-first-use
  4) if not found OR !is_active → 401
  5) if matched by email only → UPDATE users SET supabase_auth_id=$sub WHERE id=$cuid (once)
  6) attach AuthUser { id: cuid, role, ... } to context
  7) requirePermission('leads:read') → can(role, perm) else 403
```

### 4.3 Связывание аккаунтов (без дублей)

| Шаг | Действие |
|-----|----------|
| A | Админ/скрипт (позже, opt-in) создаёт пользователя в Supabase Auth с **тем же email**, что в `users.email` |
| B | Пароль: пользователь задаёт при invite / recovery в Supabase; Nest `passwordHash` остаётся для Nest login до cutover |
| C | Первый успешный Bearer на api-v2 линкует `supabase_auth_id` |
| D | Запрет: не `INSERT` нового `users` из Auth webhook без явного admin flow |

**Не делаем:** массовый сброс паролей Nest; удаление `passwordHash`; auto-create CRM user из любого Supabase signup (откроет privilege escalation).

### 4.4 Предлагаемая колонка (будущий DDL — не применять сейчас)

```sql
-- DESIGN ONLY — не выполнять
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS supabase_auth_id UUID UNIQUE;
CREATE INDEX IF NOT EXISTS users_supabase_auth_id_idx ON users (supabase_auth_id);
```

Альтернатива без DDL на первых public-only endpoints: Auth Bridge не нужен для `/public/*` и `/health`.

### 4.5 Переход со старых Nest JWT

| Фаза | Nest JWT | Supabase JWT |
|------|----------|--------------|
| Сейчас | единственный для CRM | не принимается Nest |
| Dual (после scaffold) | Nest API принимает Nest JWT | api-v2 принимает только Supabase JWT |
| CRM cutover module-by-module | модуль ещё на Nest | модуль на v2 → CRM шлёт Supabase token на v2 base URL |
| Nest off | — | только Supabase |

**На api-v2 не принимать Nest HS256** (разные trust domains; проще security model).  
Исключение не требуется: клиент знает, на какой base URL ходит.

### 4.6 Permissions model (без обхода)

1. Middleware auth → `AuthUser` из БД.  
2. Middleware/helper `requirePermission(p)` → `can(user.role, p)`.  
3. Data scoping: `canViewAllRecords(role)` — MANAGER фильтр `manager_id = user.id` (как Nest services).  
4. Не доверять `app_metadata.role` из JWT как источнику истины (можно логировать mismatch).  
5. Service role / `SUPABASE_SECRET_KEY` — **только** Worker server-side для Admin/Storage; никогда в web/CRM bundle.

---

## 5. Модель безопасности

| Слой | Контроль |
|------|----------|
| Transport | HTTPS only (CF) |
| AuthN | Supabase JWT + JWKS (`jose`) |
| AuthZ | PostgreSQL `users.role` + shared permissions |
| DB | Hyperdrive; parameterized SQL; least-privilege DB role ideally (future) |
| Webhooks | HMAC / secret token; idempotent `webhook_events` |
| Secrets | CF Secrets + Supabase vault; no git |
| CORS | allowlist |
| Abuse | CF rate limit / Hono throttle on public leads |
| Storage | private buckets + signed URLs; RLS on storage.objects |
| Realtime | Broadcast channels authorized via Supabase policies / worker-issued |
| Nest parallel | production Nest untouched; v2 isolated hostname |

---

## 6. Cloudflare Secrets, Vars, Bindings

### 6.1 Bindings (`wrangler.jsonc` — дизайн)

| Binding | Тип | Назначение |
|---------|-----|------------|
| `HYPERDRIVE` | hyperdrive | Postgres |
| (optional later) `MESSAGING_QUEUE` | queue | outbox / retries |

### 6.2 Vars (non-secret)

| Var | Пример назначения |
|-----|-------------------|
| `ENVIRONMENT` | `development` / `staging` |
| `CORS_ORIGINS` | comma list |
| `SUPABASE_URL` | project URL (public) |
| `SUPABASE_JWKS_URL` | JWKS endpoint |
| `WEB_PUBLIC_URL` | https://kadamedu.site |
| `CRM_PUBLIC_URL` | https://crm.kadamedu.site |
| `API_V2_PUBLIC_URL` | https://api-v2.kadamedu.site |

### 6.3 Secrets (values never in git / docs)

| Secret | Назначение |
|--------|------------|
| `SUPABASE_SECRET_KEY` | Admin / server |
| `SUPABASE_PUBLISHABLE_KEY` | только если нужен server-side anon pattern |
| `META_APP_SECRET` | webhook HMAC |
| `META_WEBHOOK_VERIFY_TOKEN` | hub verify |
| `WHATSAPP_APP_SECRET` / phone tokens | Cloud API (когда подключим) |
| `TELEGRAM_BOT_TOKEN` | Bot API |
| `TELEGRAM_WEBHOOK_SECRET` | header check |
| `TURNSTILE_SECRET_KEY` | public leads (если включим) |

**Не класть в Worker:** `JWT_ACCESS_SECRET` Nest (не нужен на v2), seed passwords, Baileys session material.

### 6.4 DNS / routes (позже, с разрешением)

- Worker name: `kadamedu-api-v2`
- Route/custom domain: `api-v2.kadamedu.site/*`
- **Не переключать** `api.kadamedu.site` на этом этапе

---

## 7. RLS — план политик (не включать сейчас)

### 7.1 Кто ходит в PostgREST / Realtime / Storage

| Клиент | Таблицы / объекты | Нужен RLS? |
|--------|-------------------|------------|
| Worker + postgres.js (service DB user) | почти все CRM таблицы | обходит RLS как table owner / bypass role — **ок** |
| Browser Supabase JS (anon/authenticated) | **не** давать прямой доступ к `leads`, `clients`, `messages`, `users` | если когда-либо откроем — RLS обязателен |
| Realtime Broadcast | каналы `inbox`, `conversation:{id}` | authorization через Realtime / private channels |
| Storage | `avatars`, `uploads` buckets | RLS на `storage.objects` |

**Рекомендация фазы 1–4:** CRM data API только через Worker. Browser **не** получает service key. Тогда RLS на `public.*` можно отложить, но Storage RLS готовить до первых uploads.

### 7.2 Черновик политик (DESIGN — не apply)

**Принцип:** `auth.uid()` = Supabase UUID → join `users.supabase_auth_id` → role/branch.

Примеры (псевдо):

```sql
-- DESIGN ONLY
-- users: читать свой профиль
-- leads: ADMIN/SUPERVISOR all; MANAGER where manager_id = my cuid
-- messages: участники conversation / role-based
-- storage.objects: auth.uid() path prefix or role claim
```

Полный SQL-пакет политик — отдельный документ `MIGRATION_RLS.md` перед любым `ENABLE ROW LEVEL SECURITY`.

### 7.3 Запрет на Этапе 1

- Не `ALTER TABLE … ENABLE ROW LEVEL SECURITY`
- Не создавать POLICY в production
- Не менять grants PostgREST

---

## 8. План тестирования (Этап 1 = дизайн тестов; прогон с Этапа 2)

| ID | Тест | Ожидание |
|----|------|----------|
| T1 | GET `/api/v1/health` на api-v2 | 200 |
| T2 | GET `/api/v1/public/site` vs Nest | JSON parity ключевых полей |
| T3 | POST `/api/v1/public/leads` invalid body | 400 VALIDATION |
| T4 | Protected route без Bearer | 401 |
| T5 | Bearer Supabase без link / unknown email | 401 (не создаёт user) |
| T6 | Linked user + permission | 200 / 403 по матрице ролей |
| T7 | MANAGER data scope | не видит чужие leads |
| T8 | Webhook bad signature | 401/403 |
| T9 | Webhook replay same externalId | idempotent |
| T10 | Secrets не в `/cdn-cgi` / response bodies | redaction |
| T11 | Nest api.kadamedu.site регрессия | без изменений поведения |

---

## 9. Риски Этапа 1→2

| Риск | Уровень | Митигация |
|------|---------|-----------|
| Hyperdrive + Supabase pooler нюансы (prepare/SSL) | средний | `prepare: false`; следовать CF+Supabase guide; staging first |
| DDL `supabase_auth_id` откладывается → CRM auth на v2 блокируется | средний | сначала только public routes без Auth |
| Расхождение SQL vs Prisma типов (Decimal/enum) | средний | golden tests vs Nest |
| Случайный deploy на `api.kadamedu.site` | высокий | отдельный worker name + domain `api-v2` only |
| Утечка `SUPABASE_SECRET_KEY` в frontend | высокий | только Worker secrets |
| Двойная запись leads Nest+v2 | низкий | web переключать URL атомарно per endpoint |
| Free tier limits | средний | мониторинг до cutover |
| Password dual-stack путаница пользователей | средний | чёткие invite-инструкции; Nest login пока жив |

---

## 10. Что сделано / что не сделано

### Сделано (Этап 1)

- [x] Проверка окружения и версий  
- [x] Проектирование структуры `apps/api-v2`  
- [x] Маршруты, ошибки, CORS, validation, Hyperdrive, webhooks  
- [x] Auth Bridge дизайн (cuid preserved)  
- [x] RLS план без включения  
- [x] Secrets/Bindings список  
- [x] Тест-план и риски  
- [x] Документ `MIGRATION_PHASE_1.md`

### Явно не сделано (ограничения соблюдены)

- [ ] Создание `apps/api-v2` кода  
- [ ] `npm install` новых пакетов  
- [ ] Prisma migrate / ALTER users  
- [ ] Включение RLS  
- [ ] Изменение Nest / production API / DATABASE_URL  
- [ ] Deploy / DNS `api-v2`  
- [ ] Смена паролей / дубли пользователей  
- [ ] Удаление Green-API / Wazzup / Nest

---

## 11. Следующий шаг (после твоего ок)

**Этап 2a (предложение):** scaffold `apps/api-v2` с Hono + health + public read endpoints + Hyperdrive stub config (**без** production deploy, **без** DDL).  
**Этап 2b:** Auth Bridge middleware + (после отдельного разрешения) DDL `supabase_auth_id`.

Остановиться здесь до согласования.
