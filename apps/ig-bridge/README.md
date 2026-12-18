# KADAMEDU ig-bridge

Instagram Direct для CRM через компьютер в офисе (Python + [instagrapi](https://github.com/subzeroid/instagrapi)).
Схема та же, что у `apps/wa-bridge`: постоянное WebSocket-соединение с API, без Cloudflare Tunnel.

- Входящие: Direct и «Запросы» проверяются раз в 20–40 с, без дублей (по id сообщения Instagram).
  После выключения компьютера мост продолжает с последнего сообщения, которое уже есть в CRM.
- Исходящие: очередь в API. Ответы ИИ уходят через 10–40 с. Лимит в час (30 по умолчанию) настраивается
  в CRM. Ответы старше 3 дней не отправляются. Instagram не участвует в рассылках.
- Вход: логин и пароль вводятся в CRM → «Интеграции» → Instagram. Пароль один раз передаётся мосту и
  нигде не сохраняется. Код из SMS, почты или приложения 2FA и «Я подтвердил» тоже вводятся в CRM.
- На `challenge_required`, `login_required`, `feedback_required` и «please wait» мост останавливается
  и пробует снова не раньше чем через 30 минут или по кнопке в CRM.

На диске только папка `session/`: `session.json` (сессия Instagram), `device.json` (одно постоянное
«устройство») и `pause.json` (если Instagram попросил подождать). Логи — в `logs/`.

## Установка

```powershell
cd C:\project\apps\ig-bridge
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
copy .env.example .env   # вписать IG_BRIDGE_SECRET (можно тот же, что WA_BRIDGE_SECRET)
powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
```

Задача «KADAMEDU ig-bridge» в Планировщике запускает мост при входе в Windows. `run-bridge.cmd`
перезапускает его после падения. Удалить автозапуск: `install-autostart.ps1 -Remove`.
