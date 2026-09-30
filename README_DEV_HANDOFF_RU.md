# XLARP / NightWare — безопасный пакет для доработки

Это developer handoff-копия проекта без production-данных.

## Что внутри

- актуальный frontend `app.html` ветки v1.6 Gifts Preload;
- backend realtime-ветки v1.1 (`server.js`, `lib/`, `routes/`, `tools/`);
- `package.json` и `package-lock.json`;
- публичные статические assets проекта;
- безопасный `.env.example`;
- пустая структура `database.example.json` только как справка по схеме.

## Что НАМЕРЕННО НЕ включено

- `database.json` и любые его backup/snapshot-копии;
- реальные пользователи, посты, сообщения, уведомления и сессии;
- `.env` production;
- SMTP login/password;
- реальные `ADMIN_IDS`;
- session/auth tokens;
- uploads и пользовательские изображения/вложения;
- PM2/nginx logs;
- backups;
- `node_modules`;
- legacy `server.py` (в старой реализации исторически могли быть встроенные секреты);
- production media database snapshots.

## Для локального запуска

1. Установить Node.js 20+.
2. Выполнить `npm ci`.
3. Скопировать `.env.example` в `.env` и использовать только свои dev-значения.
4. `database.json` можно не создавать: сервер стартует с пустой in-memory структурой и создаст данные после появления реального dev-пользователя. Либо использовать `database.example.json` только как ориентир.
5. Запуск: `node server.js`.

### Важно

Не подменяйте production `database.json` этим примером и не загружайте dev-БД на боевой сервер.

## Текущая ветка

Frontend: v1.6 Gifts Full Preload.
Backend: realtime v1.1 safe deploy.

Пакет предназначен для передачи разработчику/AI на аудит и доработку без раскрытия production-пользовательских данных и секретов.
