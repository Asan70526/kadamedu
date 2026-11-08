# KADAMEDU PHP-хостинг (этапы 1–2)

Node.js-проект **не удаляется**. PHP/Laravel живёт в `backend/`. Публичный сайт пока остаётся Next.js (`apps/web`).

## Стек

- Laravel **12.12** (framework 12.71), PHP **8.2–8.5**
- MySQL 8.0 / MariaDB, импорт через phpMyAdmin
- Один backend для `kadamedu.kz` и `crm.kadamedu.kz`

## Установка на обычный хостинг

1. Создайте базу MySQL в панели хостинга.
2. В phpMyAdmin импортируйте по очереди:
   - `sql/schema.sql`
   - `sql/seed.sql`
3. Загрузите папку `backend/` на хостинг. Document root = `backend/public`.
4. Скопируйте `backend/.env.example` в `backend/.env` и укажите:
   - `DB_CONNECTION=mysql`
   - `DB_HOST`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`
   - `JWT_ACCESS_SECRET` (случайная строка)
   - `APP_KEY` (`php artisan key:generate` по SSH, либо сгенерируйте локально)
5. По SSH: `composer install --no-dev --optimize-autoloader`
6. `php artisan db:seed` — создаст admin/manager/supervisor.
7. Cron: `* * * * * php /path/to/backend/artisan schedule:run`
8. Проверка: `https://api.ваш-домен/api/v1/health`

Данные:

email: admin@kadamedu.local
пароль: значение из локального `.env` / `SEED_ADMIN_PASSWORD` (не коммитить)

Локально без MySQL API-маршруты регистрируются, но health вернёт `degraded`.
