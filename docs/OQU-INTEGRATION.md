# OQU Qosymsha — интеграция KADAMEDU

Публичного API у `https://oqu-qosymsha.edu.kz` в открытой документации нет.

## Текущий согласованный способ

1. Войти в ЛК директора (две роли ИП КАДАМ: Степной-4 и Карбышева).
2. Выгрузить данные учеников / групп / посещаемости / платежей в CSV (или Excel → сохранить как CSV).
3. В CRM (ADMIN) загрузить CSV через `POST /api/v1/oqu/import` с полями:
   - `organizationCode`: `stepnoy-4` | `karbysheva-15`
   - `entity`: `students` | `groups` | `payments` | `attendance`
   - `csvText`, `fileName`
4. Аналитика: `GET /api/v1/oqu/analytics`, выгрузка `GET /api/v1/oqu/export.csv`.

Пароли портала **не** хранятся в CRM. CAPTCHA/MFA не обходятся.

## Запрос официального API

Поддержка OQU: +7 (775) 007-24-70 / Telegram.

Попросить: API-ключ организации, read-only endpoints (ученики, группы, посещаемость, платежи) для двух BIN/ролей директора ИП КАДАМ.
