# KADAMEDU — MIGRATION_PHASE_2C.md

**Этап:** 2c — Auth Bridge (**DESIGN ONLY**)  
**Дата:** 2026-11-09  
**Статус:** проектирование; **код / Prisma / SQL / DDL / Nest / deploy / DNS не изменялись**

База: [MIGRATION_AUDIT.md](./MIGRATION_AUDIT.md), [MIGRATION_PHASE_1.md](./MIGRATION_PHASE_1.md), [MIGRATION_PHASE_2A.md](./MIGRATION_PHASE_2A.md), [MIGRATION_PHASE_2B.md](./MIGRATION_PHASE_2B.md)

---

## 0. Исходное состояние (as-is)

| Компонент | Сейчас |
|-----------|--------|
| Nest access JWT | HS256, `JWT_ACCESS_SECRET`, claims `{ sub: cuid, role }` |
| Nest refresh | opaque 48B → SHA-256 в `refresh_tokens`, rotation + reuse detection |
| JwtStrategy | reload User из PG; **role из БД**, не из JWT |
| Roles | `ADMIN` \| `MANAGER` \| `SUPERVISOR` |
| Permissions | 33 строки в `@kadamedu/shared` + `can()` / `canViewAllRecords()` |
| User PK | `users.id` = **cuid** (FK по всему CRM) |
| Password | Argon2 в `users.passwordHash` |
| api-v2 | public + Hyperdrive SQL; **auth ещё нет** |
| Nest | остаётся онлайн до полного cutover |

---

## 1. Целевая схема авторизации (to-be)

```text
CRM (browser)
  ├─ login/refresh/logout → Supabase Auth (client SDK / GoTrue)
  └─ API calls → Authorization: Bearer <Supabase access_token>
                         │
                         ▼
              Cloudflare Worker api-v2
                         │
         ┌───────────────┼────────────────┐
         ▼               ▼                ▼
   jose JWKS verify   Hyperdrive SQL   can(role, perm)
   (signature/iss/    users by         from @kadamedu/shared
    aud/exp)          supabase_auth_id
                         │
                         ▼
              AuthUser { id: cuid, role from PG, ... }
```

**Разделение ответственности**

| Concern | Владелец |
|---------|----------|
| Password / MFA / session refresh | Supabase Auth |
| CRM identity PK | PostgreSQL `users.id` (cuid) |
| Role / permissions / branch scope | PostgreSQL + `@kadamedu/shared` |
| Nest JWT / RefreshToken | только Nest (`api.kadamedu.site`) до cutover |
| api-v2 Bearer | **только** Supabase access JWT |

`SUPABASE_SECRET_KEY` — **не** в обычном api-v2 request path и **никогда** в браузере (см. §14.3).

---

## 2. Последовательность проверки JWT (Worker)

### 2.0 Реальные claims Supabase access JWT

По [JWT Claims Reference](https://supabase.com/docs/guides/auth/jwt-fields) в access token **всегда** есть:

| Claim | Назначение для bridge |
|-------|----------------------|
| `iss` | Issuer `https://<ref>.supabase.co/auth/v1` — обязательная проверка |
| `aud` | Обычно `"authenticated"` (отклонять `"anon"`) |
| `exp` / `iat` | Срок жизни; jose проверяет `exp` |
| `sub` | Auth user UUID — ключ связи с CRM |
| `role` | Postgres/GoTrue role: `"authenticated"` / `"anon"` / `"service_role"` — **не** CRM Role |
| `aal` | `aal1` / `aal2` (MFA strength) |
| `session_id` | ID сессии Auth |
| `email` / `phone` | Профиль в токене (не proof of verification) |
| `is_anonymous` | Отклонять `true` для CRM |
| `app_metadata` / `user_metadata` / `amr` | Опционально; **не** источник CRM AuthZ |

**Важно про email confirmation**

- Claim **`email_confirmed` в JWT по умолчанию нет**.
- Поле `email_confirmed_at` живёт в `auth.users` и доступно через Auth Admin / `getUser()`, **не** через голый JWKS verify.
- **Нельзя** писать в коде проверку `payload.email_confirmed` — такого надёжного claim нет.
- Для invite-only CRM: подтверждение обеспечивается процессом invite + отключённым public signup; при необходимости email-link — отдельный server-side check через Admin API **вне** горячего path api-v2 (или Custom Access Token Hook, добавляющий явный claim вроде `email_verified: true` — только после явного решения).

### 2.1 Вход middleware `authRequired`

1. Прочитать `Authorization: Bearer <token>` (иначе **401**).
2. Отклонить пустой / malformed token (**401**).
3. `jose.jwtVerify(token, JWKS, options)`:
   - `JWKS = createRemoteJWKSet(new URL(SUPABASE_JWKS_URL))`
   - `issuer` = `https://<project-ref>.supabase.co/auth/v1`
   - `audience` = `authenticated` (стандарт Supabase access token)
   - проверить `exp` (jose по умолчанию)
   - алгоритм из JWKS (`RS256` / `ES256` — что выдаёт проект)
4. Из payload взять:
   - `sub` = Supabase Auth UUID (**не** cuid)
   - `email` — только как hint для controlled link; **не** как proof verification
   - отклонить если `aud` ∋ `anon` или `is_anonymous === true` или GoTrue `role === 'anon'`
5. **Игнорировать** GoTrue `role`, `app_metadata`, `user_metadata` как источник CRM AuthZ.
6. SQL (параметризованный) через Hyperdrive:

```sql
SELECT id, email, name, role, "branchId", "avatarUrl", "isActive", supabase_auth_id
FROM users
WHERE supabase_auth_id = $1::uuid
LIMIT 1;
```

7. Если нет строки — **не** создавать User. Перейти к controlled link (§4) или **401**.
8. Если `isActive = false` → **401** (`user_disabled`).
9. Положить в context:

```ts
AuthUser = {
  id,          // cuid
  email,
  name,
  role,        // из PG enum
  branchId,
  avatarUrl,
  authSub,     // Supabase UUID (для аудита)
}
```

10. Дальше route-level `requirePermission(p)` → `can(user.role, p)` иначе **403**.
11. Data scope: `canViewAllRecords(role)` как в Nest (MANAGER → own records).

### 2.2 Что api-v2 **никогда** не делает

- Не принимает Nest HS256 (`JWT_ACCESS_SECRET`).
- Не доверяет `role` из JWT.
- Не auto-INSERT в `users`.
- Не читает / не переносит `passwordHash` в Supabase.
- Не использует Nest `refresh_tokens` для выдачи access на v2.

### 2.3 Ошибки

| HTTP | code | Когда |
|------|------|-------|
| 401 | `UNAUTHORIZED` | нет/битый JWT, bad iss/aud/sig/exp, user not linked, inactive |
| 403 | `FORBIDDEN` | JWT ок, но `can(role, perm) === false` |
| 503 | `SERVICE_UNAVAILABLE` | JWKS/DB temporarily unreachable (после retry policy) |

Формат как в api-v2 сейчас: `{ error: { code, message, requestId, details } }`.

---

## 3. Endpoint `GET /api/v1/auth/me` (дизайн)

- Middleware: `authRequired` (без extra permission).
- Response (совместимо с Nest `me` по полям профиля):

```json
{
  "id": "<cuid>",
  "email": "...",
  "name": "...",
  "role": "ADMIN|MANAGER|SUPERVISOR",
  "branchId": null,
  "avatarUrl": null
}
```

- Не возвращать `passwordHash`, `supabase_auth_id` (или только во внутреннем debug под флагом).

---

## 4. План безопасного связывания аккаунтов (без дублей)

### 4.1 Принципы

1. CRM User создаётся **только** существующим Nest/admin flow (`POST /users` с permissions) — как сейчас.
2. Supabase Auth user создаётся **invite / admin create** с **тем же email**.
3. Связь: `users.supabase_auth_id = auth.users.id` (1:1 UNIQUE).
4. **Запрет** auto-provision CRM из любого signup.
5. **Не** массовый reset Nest-паролей; Argon2 hashes остаются для Nest login до cutover.

### 4.2 Рекомендуемый flow (безопасный)

```text
ADMIN creates CRM user (Nest) → email unique, role set
Admin tooling (separate from hot API) invites same email in Supabase Auth
User accepts invite / sets Supabase password
First api-v2 request with valid JWT:
  - match WHERE supabase_auth_id = sub
  - OR explicit POST /api/v1/auth/link with one-time admin-issued code
  - email auto-link ONLY if AUTH_LINK_BY_EMAIL=true AND server-side verified email
    (NOT via fictional JWT claim email_confirmed)
```

**По умолчанию:** `AUTH_LINK_BY_EMAIL=false`.

### 4.3 Atomic linking + защита от двойной привязки

Целевые инварианты:

1. Один `supabase_auth_id` → не более одного CRM `users.id`.
2. Один CRM user → не более одного `supabase_auth_id`.
3. Повторный link того же `(cuid, sub)` — идемпотентен.
4. Попытка привязать уже занятый `sub` к другому cuid — отказ.

**DDL (будущее, не сейчас):**

```sql
-- partial unique: один Auth UUID на всю таблицу
CREATE UNIQUE INDEX users_supabase_auth_id_uidx
  ON users (supabase_auth_id)
  WHERE supabase_auth_id IS NOT NULL;
```

**Atomic UPDATE (единственный writer path):**

```sql
UPDATE users
SET supabase_auth_id = $sub::uuid,
    "updatedAt" = NOW()
WHERE id = $cuid
  AND "isActive" = true
  AND (
    supabase_auth_id IS NULL
    OR supabase_auth_id = $sub::uuid  -- idempotent re-link same pair
  )
RETURNING id, supabase_auth_id;
```

| Исход | Поведение |
|-------|-----------|
| `RETURNING` 1 row | OK |
| 0 rows | 401/409 — user missing, inactive, или уже связан с **другим** sub |
| Unique violation `23505` на `supabase_auth_id` | 409 — этот Auth UUID уже у другого CRM user (гонка) |

При concurrent requests на разные cuid с одним `sub`: ровно один UPDATE пройдёт UNIQUE; второй получит `23505` → fail closed.

При concurrent link одного cuid разными `sub`: условие `supabase_auth_id IS NULL OR = $sub` оставляет первого победителя; второй sub получает 0 rows.

Опционально (усиление): `SELECT … FOR UPDATE` в транзакции до UPDATE.

### 4.4 Controlled email-link (только если флаг включён)

Не полагаться на JWT claim `email_confirmed`. Варианты proof:

1. **Предпочтительно:** только invite/admin-created Auth users + explicit link code.
2. **Если email-link нужен:** перед UPDATE вызвать Auth Admin `getUserById(sub)` (secret key в **admin tooling**, не в каждом request) и требовать `email_confirmed_at IS NOT NULL` + email match.
3. **Альтернатива:** Custom Access Token Hook, добавляющий явный `email_verified` — только после security review хука.

### 4.5 Что не делаем

- Не копируем Argon2 → Supabase.
- Не удаляем / не чистим `refresh_tokens` на этапе bridge (Nest ещё жив).
- Не меняем `users.id`.

---

## 5. Logout, refresh и отзыв доступа

### 5.1 Срок access JWT

- Supabase access JWT обычно короткий (часто **~1 hour**; точное значение — JWT expiry в Auth settings проекта).
- После `exp` Worker обязан отклонять токен (jose).
- Refresh — на клиенте через Supabase SDK (`refreshSession`); api-v2 **не** принимает Nest opaque refresh.

### 5.2 `signOut()` и уже выданный access JWT

- `supabase.auth.signOut()` инвалидирует **refresh/session** на стороне Auth.
- **Уже выданный access JWT остаётся криптографически валидным до `exp`**, пока Worker делает только локальный JWKS verify (без denylist).
- Это стандартное свойство JWT: logout ≠ мгновенный revoke access без дополнительной инфраструктуры.

### 5.3 Немедленная блокировка `isActive = false`

- На **каждом** protected request Worker читает `users.isActive` из PG.
- Выключение пользователя в CRM → следующие запросы к api-v2 получают **401**, даже если JWT ещё не истёк.
- Это основной рычаг мгновенного запрета CRM API (независимо от Auth session).

### 5.4 Стратегии отзыва до истечения JWT

| Уровень | Механизм | Когда |
|---------|----------|-------|
| L0 (обязательный) | `isActive=false` в PG на каждый request | блокировка сотрудника |
| L1 (рекомендуемый) | Клиентский `signOut` + очистка local storage | обычный logout |
| L2 (опционально) | Admin API revoke user sessions / refresh tokens | security incident |
| L3 (опционально) | Denylist `session_id` / `jti` в KV с TTL=`exp-iat` | нужен hard revoke &lt; JWT TTL |
| L4 (не в hot path) | Укоротить access token TTL в Supabase Auth settings | уменьшить окно |

**Рекомендация для KADAMEDU dual-run:** L0+L1 обязательны; L2 для admin tooling; L3 только если появится требование «kill session &lt; 60s».

### 5.5 Таблица операций

| Операция | Клиент (CRM) | Nest | api-v2 |
|----------|--------------|------|--------|
| Login | Supabase sign-in (после invite) и/или Nest login (dual) | Nest JWT | не участвует |
| Refresh | Supabase `refreshSession` | Nest opaque refresh | только новый access JWT в Bearer |
| Logout | `signOut` + clear tokens | revoke Nest refresh | L0 уже через PG; L2/L3 опционально |
| Disable user | admin UI | Nest `isActive` | тот же PG row → 401 |

**Dual-run CRM:** per-module baseURL; не смешивать Nest и Supabase Bearer на одном endpoint host без разделения.

---

## 6. Будущие изменения БД (только план — **не применять сейчас**)

### 6.1 Минимальный DDL (Этап 2d+, по отдельному разрешению)

```sql
-- DESIGN ONLY — do not execute in 2c
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS supabase_auth_id UUID NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_supabase_auth_id_uidx
  ON users (supabase_auth_id)
  WHERE supabase_auth_id IS NOT NULL;
```

Prisma (позже):

```prisma
supabaseAuthId String? @unique @map("supabase_auth_id") @db.Uuid
```

### 6.2 Не требуется для bridge

- Менять PK на UUID Auth.
- Удалять `passwordHash` / `refresh_tokens`.
- RLS enable (CRM SQL остаётся через Worker + service DB role).

### 6.3 Опционально позже

- `auth_link_tokens` table для one-time link codes.
- Trigger/audit на link events (можно через `activities`).

---

## 7. Middleware design (будущий код api-v2)

```text
src/middleware/auth.ts          — authRequired / optionalAuth
src/middleware/require-permission.ts
src/auth/jwks.ts                — createRemoteJWKSet + cached
src/auth/bridge.ts              — resolveCrmUser(sql, claims)
src/modules/auth/routes.ts      — GET /me ; later POST /link
```

Зависимость (Этап 2d): `jose` (уже запланирован в Phase 1).

Env / secrets для **обычного** api-v2 (hot path):

| Name | Where | Notes |
|------|-------|-------|
| `SUPABASE_URL` | vars | public |
| `SUPABASE_JWKS_URL` | vars | `.../auth/v1/.well-known/jwks.json` |
| `SUPABASE_JWT_AUD` | vars | default `authenticated` |
| `AUTH_LINK_BY_EMAIL` | vars | default `false` |
| `SUPABASE_PUBLISHABLE_KEY` | optional vars | только если понадобится anon client pattern; не secret |

**Не класть в api-v2 Worker:** `SUPABASE_SECRET_KEY` (см. §14.3 — отдельный admin surface).

---

## 8. Security risks

| Risk | Severity | Mitigation |
|------|----------|------------|
| Fake `email_confirmed` claim check | high | claim отсутствует; не использовать; invite / Admin getUser / hook |
| Email auto-link account takeover | high | default off; invite-only |
| Trusting JWT `role` (GoTrue or forged CRM role) | high | CRM role only from PG |
| Accepting Nest JWT on v2 | high | JWKS-only; Nest HS256 fails |
| Secret key in frontend or hot Worker | critical | browser never; admin tooling only |
| Access JWT valid after signOut until exp | medium | short TTL; L0 `isActive`; optional denylist |
| Double-link same Auth UUID to two CRM users | high | UNIQUE + atomic UPDATE + 23505 handling |
| Race on concurrent link | high | idempotent WHERE + unique index |
| Orphan Supabase users without CRM row | medium | 401; admin invite/link |
| Stale linked user after email change | medium | policy: forbid or re-link |
| JWKS fetch outage | medium | cache keys; 503 |
| Dual auth confusion in CRM | medium | per-module API base URL |
| Open signup | high | disable public signup |

---

## 9. Тестовые сценарии (для Этапа 2d+)

| ID | Scenario | Expect |
|----|----------|--------|
| A1 | No Authorization | 401 |
| A2 | Nest HS256 Bearer | 401 |
| A3 | Expired Supabase JWT | 401 |
| A4 | Wrong audience/issuer | 401 |
| A4b | `aud=anon` / `is_anonymous=true` | 401 |
| A5 | Valid JWT, no CRM user / no link | 401 |
| A6 | Valid JWT, linked, `isActive=false` | 401 (even if JWT unexpired) |
| A7 | Valid linked ADMIN → `/auth/me` | 200 + cuid + role from PG |
| A8 | MANAGER without `managers:write` | 403 |
| A9 | ADMIN with permission | 200 |
| A10 | JWT GoTrue `role=authenticated` + forged metadata ADMIN; PG MANAGER | AuthZ as MANAGER |
| A11 | Link-by-email flag off + unlinked | 401 (no auto link) |
| A12 | Controlled link success once | sets `supabase_auth_id`; repeat idempotent |
| A13 | Same Auth `sub` → second CRM user | UNIQUE / 409 |
| A13b | Concurrent link same `sub` two cuid | exactly one wins |
| A14 | Nest login still works on Nest API | regression pass |
| A15 | Refresh via Supabase client for v2 | new access accepted |
| A16 | After `signOut`, old access before exp | still verifies cryptographically unless L2/L3; CRM UI must drop token |
| A17 | Code must not read `payload.email_confirmed` | static/review guard |

---

## 10. План безопасного перехода с NestJS

```mermaid
sequenceDiagram
  participant CRM
  participant Nest
  participant V2 as api_v2
  participant SA as SupabaseAuth
  participant PG as Postgres

  Note over Nest,V2: Phase dual-run
  CRM->>Nest: Nest JWT modules
  CRM->>SA: login/refresh for v2 modules
  CRM->>V2: Supabase Bearer
  V2->>SA: JWKS verify
  V2->>PG: users by supabase_auth_id

  Note over Nest: Later cutover
  CRM->>SA: all auth
  CRM->>V2: all CRM API
  Nest-->>Nest: drain then stop
```

| Phase | Auth | API |
|-------|------|-----|
| **Now (2c)** | Nest only for CRM | Nest + v2 public |
| **2d** | Bridge code + DDL (после ок) | `/auth/me` on v2 |
| **2e** | Invite/link existing managers | first protected CRM modules on v2 |
| **Dual** | Nest JWT **and** Supabase sessions coexist | module feature flags |
| **Cutover** | CRM uses only Supabase Auth | all modules → v2 |
| **Nest off** | — | только после soak + checklist |

Критерии готовности к отключению Nest auth:

- [ ] Все CRM users имеют `supabase_auth_id`
- [ ] Login/refresh/logout только через Supabase в CRM
- [ ] Permissions parity 33/33
- [ ] Nest JWT больше не используется клиентом
- [ ] Rollback plan: временно вернуть Nest baseURL

---

## 11. Что сознательно отложено

- Реализация middleware / jose install
- DDL `supabase_auth_id`
- Изменение CRM login UI
- Storage RLS / Realtime auth channels
- Перенос password hashes

---

## 12. Следующий шаг (после согласования)

**Этап 2d (implementation, отдельное разрешение):**

1. Согласовать DDL `supabase_auth_id`.
2. Установить `jose`, env vars/secrets на api-v2.
3. Реализовать JWKS middleware + `GET /auth/me`.
4. Тесты A1–A15 (mock JWKS + SQL).
5. Без отключения Nest.

---

## 13. Остановка (после Security Review)

**2c = DESIGN ONLY + Security Review.**  
Код, Prisma, SQL/DDL, Nest, DNS, production secrets, deploy — **не изменялись**.

---

## 14. Security Review (дополнение к 2c)

### 14.1 Supabase JWT claims — выводы review

1. **Надёжные для verify:** `iss`, `aud`, `exp`, `sub`, signature via JWKS.
2. **`role` в JWT** = GoTrue/Postgres role (`authenticated`), **не** CRM `ADMIN|MANAGER|SUPERVISOR`.
3. **`email` в JWT** — convenience claim; сам по себе **не** доказывает подтверждение почты.
4. **`email_confirmed` / `email_confirmed_at` в access JWT по умолчанию отсутствуют** — нельзя строить AuthZ/link на вымышленном claim.
5. Подтверждение email: invite-only процесс, либо Admin `getUser` / Custom Access Token Hook с явным `email_verified`, либо отказ от email-link.
6. Отклонять `anon` / `is_anonymous=true` для CRM endpoints.

**Правка дизайна относительно черновика 2c:** убрана зависимость от `email_confirmed` в JWT (§2.0, §4.4).

### 14.2 Logout / revocation — выводы review

| Вопрос | Ответ дизайна |
|--------|----------------|
| TTL access JWT | Задаётся в Supabase Auth (часто ~1h); Worker чтит только `exp` |
| После `signOut` | Refresh/session отозваны; **access JWT валиден до exp** при чистом JWKS verify |
| `isActive=false` | **Немедленный** отказ на api-v2 (PG read каждый request) |
| Hard revoke &lt; TTL | Опционально L2 Admin revoke sessions / L3 denylist `session_id` |
| Минимальный must-have | L0 (`isActive`) + L1 (client signOut) + короткий TTL |

Не утверждать, что `signOut` мгновенно убивает access JWT без L2/L3.

### 14.3 `SUPABASE_SECRET_KEY` — разделение поверхностей

```text
[Browser CRM]  →  publishable/anon only (if any)  →  NEVER secret
[api-v2 Worker hot path]  →  JWKS + Hyperdrive SQL  →  NO secret key
[Admin tooling / separate Worker / CI script]
      →  SUPABASE_SECRET_KEY for: inviteUser, getUserById, revoke sessions
      →  locked to admin auth (Nest ADMIN or break-glass)
```

Правила:

1. Secret key **не** в frontend bundle, `.env` CRM/web, `NEXT_PUBLIC_*`.
2. Обычный api-v2 **не** хранит secret в wrangler secrets, пока не появится отдельный admin route — предпочтительно **отдельный** `kadamedu-auth-admin` Worker или offline script.
3. Invite/link/revoke — узкий admin surface с собственным audit log.
4. Minimization: hot path достаточно JWKS URL (public) + DB.

### 14.4 Повторное связывание UUID ↔ CRM

Защита слоями:

1. **UNIQUE** на `users.supabase_auth_id` (partial).
2. UPDATE только если `supabase_auth_id IS NULL OR = $sub` (нельзя тихо перепривязать другой sub).
3. Обработка Postgres `23505` → 409 fail closed.
4. Нет API «force relink» без ADMIN + audit.
5. Запрет auto-create второго CRM user под тот же email/Auth.

### 14.5 Atomic linking и гонки

| Гонка | Исход при UNIQUE + atomic WHERE |
|-------|----------------------------------|
| Два request: один `sub` → cuid A и cuid B | Один успех, второй `23505` / 409 |
| Два request: один cuid → sub1 и sub2 | Первый выигрывает; второй 0 rows |
| Повтор того же `(cuid, sub)` | Idempotent success |
| Link без транзакции FOR UPDATE | Достаточно UNIQUE+WHERE для инварианта; FOR UPDATE — усиление |

Рекомендация реализации 2d: одна функция `linkAuthUser(sql, cuid, sub)` + единый error mapper; без «read then write» без условия.

### 14.6 Итог review

Дизайн Auth Bridge **приемлем** при условиях:

- не использовать несуществующий JWT claim подтверждения email;
- честно моделировать logout (JWT until exp + `isActive` для kill switch);
- держать `SUPABASE_SECRET_KEY` вне hot api-v2;
- linking только atomic + UNIQUE.

Готовность к Этапу **2d** — после отдельного разрешения на DDL и код.
