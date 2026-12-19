# KADAMEDU — MIGRATION_AUDIT.md

**Режим:** READ ONLY (код, БД, production и NestJS не изменялись)  
**Дата:** 2026-11-09  
**Цель:** карта миграции NestJS → Cloudflare Workers + Supabase (PostgreSQL / Auth / Realtime / Storage)

---

## 1. Текущая архитектура

```text
[Web Workers] kadamedu.site          ──HTTP──┐
[CRM Workers] kadamedu-crm…          ──HTTP──┤
                                             ▼
                              NestJS API  api/v1  (Node + tunnel / api.kadamedu.site)
                                  │
                    ┌─────────────┼─────────────┐
                    ▼             ▼             ▼
              Prisma ORM    Socket.IO      Baileys / GramJS
                    │        /realtime     Meta Instagram webhooks
                    ▼             │             │
         Supabase PostgreSQL      │        .data/messaging (enc)
         (pooler DATABASE_URL)    │        uploads/ (локальный диск)
                                  ▼
                           CRM браузер (WS)
```

| Слой | Сейчас | Целевое (из плана) |
|------|--------|--------------------|
| Сайт / CRM | Cloudflare Workers (OpenNext) | без изменений хостинга |
| API | NestJS на Node (+ Cloudflare Tunnel) | Cloudflare Worker (`api.kadamedu.site`) |
| БД | Supabase PostgreSQL + Prisma | та же БД; доступ из Worker |
| Auth | Nest JWT (HS256) + opaque refresh | Supabase Auth (+ мост к `users`) |
| Realtime | Socket.IO `/realtime` | Supabase Realtime |
| Файлы | локальный `UPLOADS_DIR` + `/uploads` | Supabase Storage |
| Мессенджеры | Baileys / GramJS / Meta IG | WhatsApp Cloud API + Telegram Bot API (+ IG webhooks) |
| Фоновые задачи | `@Cron` / `@Interval` в Nest | Cloudflare Queues / Cron Triggers |

**Важное:** PostgreSQL уже на Supabase. Миграция — смена способа доступа и рантайма API, не перенос данных на D1.

---

## 2. Полная инвентаризация API

### 2.1 Сводка

| Метрика | Значение |
|---------|----------|
| Controller files | 19 |
| `@Controller` classes | 21 |
| HTTP routes | **129** (prefix `api/v1`) |
| `*.service.ts` | 25 (+ PrismaService) |
| Guards | JwtAuthGuard, RolesGuard, PermissionsGuard (+ ThrottlerGuard) |
| Strategies | JwtStrategy (`passport-jwt`) |
| Custom interceptors | нет (только `FileInterceptor` на uploads) |
| Exception filter | `AllExceptionsFilter` |
| Prisma models | **34** |
| Prisma enums | **20** |
| Permissions | **33** |
| Roles | ADMIN, MANAGER, SUPERVISOR |

### 2.2 Global wiring

- Prefix: `api/v1` — `apps/api/src/main.ts`
- APP_GUARD order: Throttler → JwtAuth → Roles → Permissions — `apps/api/src/app.module.ts`
- Static: `/uploads` (вне prefix)
- Swagger: `/api/docs` (non-prod)

### 2.3 Публичные endpoints (`@Public`)

| Method | Path |
|--------|------|
| GET | `/health` |
| GET | `/public/site` |
| GET | `/public/courses/:slug` |
| GET | `/public/branches` |
| GET | `/public/branches/:slug` |
| POST | `/public/leads` |
| POST | `/auth/login` |
| POST | `/auth/refresh` |
| POST | `/auth/logout` |
| GET | `/messaging/instagram/callback` |
| GET/POST | `/messaging/instagram/webhook` |
| POST | `/webhooks/wazzup` |

Остальные маршруты требуют JWT Bearer.

### 2.4 Controllers → endpoints (полный список)

#### Auth — `auth.controller.ts`

| Method | Path | Auth |
|--------|------|------|
| POST | `/auth/login` | Public |
| POST | `/auth/refresh` | Public |
| POST | `/auth/logout` | Public |
| GET | `/auth/me` | JWT |
| POST | `/auth/change-password` | JWT |

#### Users — `users.controller.ts`

| Method | Path | Permission / Role |
|--------|------|-------------------|
| GET | `/users` | managers:read |
| GET | `/users/managers` | managers:read |
| POST | `/users` | managers:write |
| PATCH | `/users/:id` | managers:write |
| POST | `/users/:id/reset-password` | Roles(ADMIN) |

#### Branches — `branches.controller.ts`

| Method | Path | Auth |
|--------|------|------|
| GET | `/public/branches` | Public |
| GET | `/public/branches/:slug` | Public |
| GET | `/branches` | branches:read |
| POST | `/branches` | branches:write |
| PATCH | `/branches/:id` | branches:write |
| DELETE | `/branches/:id` | branches:write |

#### Content (public + admin)

| Method | Path | Auth |
|--------|------|------|
| GET | `/public/site` | Public |
| GET | `/public/courses/:slug` | Public |
| GET/POST/PATCH/DELETE | `/content/courses[+/:id]` | content:read/write |
| GET/POST/PATCH/DELETE | `/content/programs[+/:id]` | content:read/write |
| GET/POST/PATCH/DELETE | `/content/teachers[+/:id]` | content:read/write |
| GET/POST/PATCH/DELETE | `/content/testimonials[+/:id]` | content:read/write |
| GET/POST/PATCH/DELETE | `/content/faq[+/:id]` | content:read/write |
| GET/PATCH | `/content/site-settings` | settings:read/write |

#### Leads

| Method | Path | Auth |
|--------|------|------|
| POST | `/public/leads` | Public |
| GET | `/leads`, `/leads/board`, `/leads/board-summary`, `/leads/:id` | leads:read |
| POST | `/leads` | leads:write |
| PATCH | `/leads/:id`, `.../status`, `.../move` | leads:write |
| PATCH | `/leads/:id/assign` | leads:assign |
| POST | `/leads/:id/comments` | leads:write |
| DELETE | `/leads/:id` | leads:delete |

#### Clients

| Method | Path | Auth |
|--------|------|------|
| GET | `/clients`, `/clients/:id` | clients:read |
| PATCH | `/clients/:id` | clients:write |
| POST/PATCH/DELETE | `/clients/:id/children[+/:childId]` | clients:write |

#### Appointments

| Method | Path | Auth |
|--------|------|------|
| GET | `/appointments`, `/appointments/:id` | schedule:read |
| POST/PATCH/DELETE | `/appointments[+/:id]` | schedule:write |
| PATCH | `/appointments/:id/status` | schedule:write |

#### Conversations / Channels / Messaging

| Method | Path | Auth |
|--------|------|------|
| GET | `/conversations`, `/stats`, `/assignable-users`, `/:id`, `/:id/messages` | conversations:read |
| POST | `/:id/messages` | messages:send |
| POST | `/:id/notes` | messages:note |
| POST | `/:id/read` | conversations:read |
| POST | `/:id/assign` | conversations:assign |
| POST | `/:id/takeover`, `/:id/ai-mode` | conversations:write |
| POST | `/:id/close`, `/:id/reopen` | conversations:close |
| DELETE | `/:id` | conversations:write |
| GET | `/channels` | conversations:read |
| GET | `/channels/status` | integrations:manage |
| PATCH | `/channels/:id` | integrations:manage |
| GET | `/messaging/status` | integrations:manage |
| POST | `/messaging/connect|disconnect|reconnect` | integrations:manage |
| GET | `/messaging/whatsapp/qr` | integrations:manage |
| GET | `/messaging/instagram/oauth-url` | integrations:manage |
| GET | `/messaging/instagram/callback` | Public |
| GET/POST | `/messaging/instagram/webhook` | Public |
| POST | `/webhooks/wazzup` | Public (контроллер в коде; модуль не регистрирует — legacy) |

#### AI / Automation / Analytics / Audit / OQU / Health / Uploads

| Area | Paths (summary) | Auth |
|------|-----------------|------|
| AI | `/ai/status|settings|probe|smoke|knowledge|suggestions|sales-overview|director-chat` + suggest/approve/reject | ai:*, conversations:write, messages:send, analytics:view |
| Automation | `/automation`, `/automation/rules`, PATCH `.../:key` | automation:read/write |
| Analytics | `/analytics/overview|channels|quality|workload` | dashboard:view / analytics:view |
| Audit | GET `/audit` | audit:read |
| OQU | `/oqu/organizations|analytics|export.csv`, POST `/oqu/import` | analytics:view; import = ADMIN + integrations:manage |
| Health | GET `/health` | Public |
| Uploads | POST `/uploads` | uploads:write |

**Замечание:** `UploadsModule` импортируется в `app.module.ts`, но каталог `apps/api/src/modules/uploads/` **отсутствует в дереве исходников** — риск поломанного билда / устаревшей ссылки. Аватары мессенджеров пишутся напрямую в `UPLOADS_DIR/avatars/`.

### 2.5 Services (25)

Auth, Users, Branches, Content, Leads, Clients, Appointments, Conversations, Channels, GreenApi, Wazzup, Messaging (+ WhatsApp, Telegram, Instagram, Sessions), Ai, AiSalesAnalytics, Automation, Analytics, Audit, Oqu, Uploads (ссылка), WebhookProcessor, GreenApiPoller, PrismaService.

### 2.6 Cron / Interval

| Job | Schedule | Status |
|-----|----------|--------|
| `AiOutboxScheduler` | `*/1 * * * *` | active |
| `FollowUpScheduler` | `*/15 * * * *` (Asia/Almaty) | active |
| `WebhookProcessorService` | Interval 20s (Wazzup backlog) | registered; Wazzup webhook controller **не** в модуле |
| `GreenApiPollerService` | Interval 3s | **не зарегистрирован** в module |

### 2.7 Socket.IO

- Namespace: `/realtime`
- Auth: JWT в `handshake.auth.token` / query
- Rooms: `user:{id}`, `inbox`, `conversation:{id}`
- События: `messaging.qr|status`, `message.*`, `conversation.*`, `channel.updated`, `notification.new`, `lead.*`, `appointment.*`, `ai.suggestion|handoff`

### 2.8 Локальные данные

| Path | Назначение |
|------|------------|
| `MESSAGING_SESSIONS_DIR` (`.data/messaging`) | encrypted Baileys/GramJS/Meta sessions |
| `.data/green-api.json`, `.data/wazzup.json` | legacy credentials |
| `UPLOADS_DIR` (`./uploads`) | публичные файлы / аватары |

---

## 3. Карта базы данных

### 3.1 Модели (34)

SiteSettings, Branch, Course, Program, Teacher, Testimonial, Faq, User, RefreshToken, Client, Child, Lead, LeadStageHistory, Student, Channel, Conversation, Message, AISuggestion, KnowledgeBaseEntry, AISettings, AiInboundReceipt, AiOutbox, AutomationRule, Appointment, Activity, Notification, WebhookEvent, OquOrganization, OquSyncRun, OquStudent, OquGroup, OquPayment, OquAttendance + implicit `_CourseToTeacher`.

### 3.2 Enums (20)

Role, Language, LeadStatus, LeadPaymentPath, LeadLostReasonCode, LeadSource, ChannelType, ChannelStatus, ConversationStatus, AiMode, MessageDirection, MessageType, MessageStatus, SuggestionStatus, StudentStatus, AppointmentType, AppointmentStatus (+ связанные в schema).

### 3.3 RLS / SQL

В Prisma migrations: **нет RLS, нет POLICY, нет TRIGGER/FUNCTION**.  
Авторизация — только в Nest (guards + `ROLE_PERMISSIONS`).

### 3.4 Совместимость с Supabase Auth

- `User.id` = **cuid**, FK по всему CRM — **нельзя** заменить на UUID Auth без массовой миграции FK.
- Нет колонки `supabaseAuthId` / link.
- Пароли: Argon2 в `passwordHash` ≠ типичный hash Supabase Auth → прозрачный SSO пароля без миграции/reset невозможен.
- **Безопасно:** оставить `users` как CRM identity; добавить nullable link; не удалять строки.

### 3.5 Доступ из Cloudflare Workers

| Способ | Оценка |
|--------|--------|
| Prisma + Hyperdrive | ближе к текущему коду; тяжёлый бандл |
| postgres.js + Hyperdrive | легче; ручной маппинг 20 enum + Decimal |
| Supabase JS / PostgREST | удобно для Storage/Auth; **не** замена Prisma для всей CRM без RLS |

Рекомендация плана: **один Worker API** + Postgres (Hyperdrive/pooler); Edge Functions только точечно.

---

## 4. Авторизация и безопасность

### 4.1 Схема сейчас

```text
Login (email+password, Argon2)
  → access JWT HS256 { sub: userId, role }  (Bearer)
  → refresh opaque 48B → SHA-256 в refresh_tokens (+ cookie kad_refresh)
JwtStrategy.validate → reload User from DB (role/isActive из БД, не из JWT claim)
RolesGuard / PermissionsGuard → packages/shared ROLE_PERMISSIONS
```

- Публичной **регистрации нет** — пользователей создаёт ADMIN/managers:write.
- `JWT_REFRESH_SECRET` в env **не используется** (refresh не JWT).
- Supabase JWKS / keys в `.env` **зарезервированы**, Nest **не читает**.

### 4.2 Permissions (33)

Полный список в `packages/shared/src/permissions.ts`:  
dashboard, conversations.*, messages.*, leads.*, clients.*, students.*, schedule.*, branches.*, content.*, managers.*, ai.*, automation.*, analytics, audit, settings.*, integrations:manage, uploads:write.

| Role | Суть |
|------|------|
| ADMIN | все 33 |
| MANAGER | операционный CRM (без managers/settings/audit/integrations write и части admin write) |
| SUPERVISOR | read-mostly + audit/settings read |

### 4.3 Переход на Supabase Auth без потери аккаунтов

**Да, при мосте:**

1. Добавить `supabaseAuthId` (позднее, отдельным этапом с разрешением) или матчить по `email`.
2. После login Supabase — resolve CRM `User` → сохранить cuid как внутренний id.
3. Permissions оставить в коде/RLS по `role` из `users`.
4. `RefreshToken` Nest при cutover инвалидировать (forced re-login).
5. Dual-verify окно: Nest JWT + Supabase JWT, пока CRM не переключён.

**Сегодня JWKS несовместим «из коробки»** с `JwtStrategy` (HS256 + cuid `sub`).

---

## 5. Интеграции

### 5.1 Активные

| Интеграция | Технология | Edge-friendly? |
|------------|------------|----------------|
| WhatsApp | Baileys long-lived socket + QR | **Нет** |
| Telegram | GramJS MTProto + QR | **Нет** |
| Instagram | Meta OAuth + signed webhooks + Graph send | **Да** (уже webhook) |
| AI | HTTP Chat Completions + outbox/cron | частично (Queues/Cron) |

### 5.2 Legacy (код есть, не в проде)

Green-API poller, Wazzup webhook controller — не подключены к module graph / outbound отключён в conversations.

### 5.3 Замена на официальные API

| Сейчас | Цель | Потери |
|--------|------|--------|
| Baileys QR личного WA | WhatsApp Cloud API (WABA) | QR личного аккаунта, presence/LID, неофициальный multi-device |
| GramJS user QR | Telegram Bot API | личный аккаунт, last seen, DM вне bot rules |
| Meta IG | оставить webhook Worker | Meta policy limits |

**Вывод:** полноценный 24/7 без домашнего ПК **требует** отказа от Baileys/GramJS **или** отдельного всегда-включённого Node worker только для сессий (не цель плана).

---

## 6. Проблемы совместимости

1. **Long-lived sockets** не живут в Workers/Edge (CPU/time limits).
2. **Socket.IO Gateway** ≠ Supabase Realtime 1:1 (rooms/events надо перепроектировать; Broadcast + auth).
3. **Нет RLS** — открытие PostgREST без политик опасно.
4. **cuid vs Auth UUID** — нужен link, не swap PK.
5. **Локальные uploads/sessions** — нужны Storage + secrets store.
6. **UploadsModule отсутствует** в src при импорте в app.module.
7. **Free tier limits** (Workers req/day, Edge 150s/day, PG 500MB, pause) — CRM 24/7 на free не гарантируется.
8. **Prisma на Workers** — не drop-in Nest `PrismaService`.
9. **Пароли Argon2** — не переносятся в Supabase Auth без reset/import strategy.
10. **Wazzup/Green legacy** — не путать с активным messaging path при миграции.

---

## 7. Целевая архитектура

```text
Cloudflare
  kadamedu.site · crm.kadamedu.site · api.kadamedu.site (Worker)
        │
        ▼
Supabase
  PostgreSQL (существующая) · Auth · Storage · Realtime
        │
        ▼
Внешние API
  WhatsApp Cloud · Telegram Bot · Meta IG · платежи
```

**Единая точка входа API:** Cloudflare Worker.  
Supabase Edge Functions — только точечные задачи при необходимости.  
NestJS остаётся до успешного параллельного прогона.

---

## 8. План миграции по этапам

| Этап | Содержание | Nest |
|------|------------|------|
| **0** | Этот аудит + решения по вопросам в §11 | без изменений |
| **1** | Backup PG; инвентаризация данных; проектирование RLS/Auth bridge (без apply без разрешения) | работает |
| **2** | `api-v2` Worker: health + public site/leads/branches (read) | dual |
| **3** | Auth bridge: Supabase Auth → map User → permissions | dual |
| **4** | CRM modules: users, branches, content, leads, clients, appointments | dual |
| **5** | Conversations history (DB) + Realtime; webhooks IG | dual |
| **6** | Queues/Cron: AI outbox, follow-ups | dual |
| **7** | Messaging cutover → Cloud/Bot API | dual |
| **8** | Storage cutover; CRM/Web env → api-v2 | dual |
| **9** | Switch `api.kadamedu.site`; soak; **then** stop Nest | Nest off |

**Принцип:** перенос функциональности → проверка → только потом отключение Nest.  
**Не делать сейчас:** удаление Nest, migrate DB, смена DATABASE_URL, prod deploy без отдельного разрешения.

---

## 9. Риски и ограничения

| Риск | Уровень | Митигация |
|------|---------|-----------|
| Потеря QR WhatsApp/Telegram UX | высокий | согласовать бизнес-замену на Cloud/Bot |
| Free tier pause/limits | высокий | платные планы до cutover |
| Регресс permissions | высокий | таблица тестов + dual-run |
| Потеря сессий messaging | высокий | re-link каналов на новые API |
| Realtime event parity | средний | карта событий Socket.IO → каналы Realtime |
| Decimal/enum в Worker SQL | средний | типизированный слой / Prisma adapter |
| Uploads gap в Nest src | средний | починить до/во время Storage migrate |
| Долгий dual-run | средний | feature flags per module |

---

## 10. Критерии готовности к отключению NestJS

- [ ] Все необходимые HTTP endpoints перенесены (см. §12) и проходят parity-тесты
- [ ] 34 модели и связи сохранены (без потери данных)
- [ ] Вход/выход через целевой Auth; роли и 33 permissions корректны
- [ ] CRM работает без Nest (leads, clients, schedule, conversations history)
- [ ] Мессенджеры принимают и отправляют через целевые API
- [ ] Realtime без Socket.IO Gateway
- [ ] Файлы из Supabase Storage
- [ ] Сайт и CRM 24/7 без домашнего ПК
- [ ] Soak period без критичных инцидентов
- [ ] Rollback plan (DNS/tunnel обратно на Nest) проверен
- [ ] Nest остановлен только после пунктов выше

---

## 11. План тестирования

| Область | Проверки |
|---------|----------|
| Auth | login/refresh/logout/me/change-password; blocked user; reuse refresh |
| Roles | ADMIN/MANAGER/SUPERVISOR матрица permissions |
| CRM leads | public lead → board → status/move/assign/delete |
| Clients | CRUD + children; scoping MANAGER |
| Schedule | appointments CRUD + status |
| Content | public site RU/KK/EN; admin CMS CRUD |
| Messaging | inbound webhook → conversation; outbound send; status updates |
| Realtime | new message / lead update в CRM без refresh |
| Webhooks | IG signature verify; idempotency WebhookEvent |
| Files | upload → public URL; avatar display |
| i18n | RU/KK/EN страницы сайта + CRM labels |
| Load / recovery | Worker 5xx, queue retry, cron catch-up, DB reconnect |
| Cutover | api-v2 vs Nest response diff на golden set |

---

## 12. Таблица соответствия endpoints

Статус на момент аудита: **NOT_STARTED** для всех (код Worker API ещё не создавался).  
Доступ к данным в цели: **Worker → Postgres (Hyperdrive/pooler)**; Auth: **Supabase JWT → map User** (после этапа Auth). Public остаётся без user JWT.

| Nest (api/v1) | Worker (цель) | Data access | Auth | Status |
|---------------|---------------|-------------|------|--------|
| GET /health | GET /health | none | public | NOT_STARTED |
| GET /public/site | GET /public/site | PG read | public | NOT_STARTED |
| GET /public/courses/:slug | same | PG read | public | NOT_STARTED |
| GET /public/branches | same | PG read | public | NOT_STARTED |
| GET /public/branches/:slug | same | PG read | public | NOT_STARTED |
| POST /public/leads | same | PG write | public + anti-abuse | NOT_STARTED |
| POST /auth/login | POST /auth/login *or* Supabase client login | Auth + PG users | public | NOT_STARTED |
| POST /auth/refresh | Supabase refresh / session | Auth | public | NOT_STARTED |
| POST /auth/logout | logout + revoke | Auth | public | NOT_STARTED |
| GET /auth/me | GET /auth/me | PG users | user | NOT_STARTED |
| POST /auth/change-password | Auth update password | Auth + PG | user | NOT_STARTED |
| GET/POST/PATCH /users* | same paths | PG users | managers:* / ADMIN | NOT_STARTED |
| CRUD /branches | same | PG | branches:* | NOT_STARTED |
| CRUD /content/* | same | PG | content:*/settings:* | NOT_STARTED |
| CRUD /leads* | same | PG | leads:* | NOT_STARTED |
| CRUD /clients* | same | PG | clients:* | NOT_STARTED |
| CRUD /appointments* | same | PG | schedule:* | NOT_STARTED |
| /conversations* | same | PG + Realtime | conversations:*/messages:* | NOT_STARTED |
| /channels* | same | PG | conversations:read / integrations:manage | NOT_STARTED |
| /messaging/* (QR/connect) | **replace** Cloud/Bot link flows | provider APIs + PG | integrations:manage | NOT_STARTED |
| IG webhook/callback | Worker webhook routes | PG + Meta | public signed | NOT_STARTED |
| POST /webhooks/wazzup | drop or re-enable | PG | signed | DEFER/LEGACY |
| /ai/* | Worker + Queues | PG + AI HTTP | ai:* | NOT_STARTED |
| /automation* | Worker | PG | automation:* | NOT_STARTED |
| /analytics* | Worker | PG aggregate | dashboard/analytics | NOT_STARTED |
| GET /audit | Worker | PG activities | audit:read | NOT_STARTED |
| /oqu* | Worker | PG oqu_* | analytics / ADMIN | NOT_STARTED |
| POST /uploads | Storage upload API | Supabase Storage | uploads:write | NOT_STARTED |
| WS /realtime | Supabase Realtime channels | Realtime | Auth | NOT_STARTED |
| Cron AI outbox/follow-up | CF Cron / Queues | PG | system | NOT_STARTED |

*Детальный 1:1 список из 129 строк совпадает с §2.4; все строки на старте NOT_STARTED.*

---

## 13. Краткое резюме

1. Nest API большой: **~129 endpoints**, **34 модели**, **33 permissions**, свой JWT — не Supabase Auth.
2. БД уже на Supabase Postgres; RLS нет; Prisma — единственный data layer.
3. Блокер 24/7 без ПК: **Baileys + GramJS + Socket.IO + локальные sessions/uploads**.
4. Целесообразный путь: **Worker API + Supabase Auth/Realtime/Storage + официальные messenger APIs**; Nest dual-run до soak.
5. `@supabase/server` / полный rewrite Auth **не начинать** до решений по вопросам ниже.
6. Этот документ — только анализ; production и Nest не трогались.

---

## 14. Вопросы, требующие решения

1. **WhatsApp:** согласны ли на отказ от QR личного Baileys в пользу WhatsApp Cloud API (WABA)?
2. **Telegram:** достаточно ли Bot API вместо личного GramJS-аккаунта?
3. **Auth cutover:** dual-login период + forced password reset, или импорт пользователей в Supabase Admin API?
4. **Worker DB driver:** Prisma+Hyperdrive или postgres.js (быстрее старт, больше ручной работы)?
5. **Один домен API:** сразу `api-v2.kadamedu.site` или path-based canary на том же host?
6. **Тарифы:** готовы ли перейти на платный Supabase/Cloudflare до отключения Nest (из-за free limits/pause)?
7. **UploadsModule:** чинить в Nest до миграции Storage или сразу проектировать Storage-only?
8. **Green-API/Wazzup legacy:** окончательно удалить из плана или оставить fallback?
9. **Realtime:** достаточно Broadcast по inbox/conversation, или нужны Presence-эквиваленты Socket.IO?
10. **Порядок модулей:** подтвердить старт с public+health+auth bridge, затем leads/CRM?

---

*Конец отчёта. Следующий шаг после ответов на §14 — этапный план реализации модуля №1 без отключения Nest.*
