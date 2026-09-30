# Sanitization report

Из исходной server-копии в этот handoff-пакет НЕ переносились:

- `.env`;
- `database.json`, `.bak`, `.1`, `.2`, `.3`, `before-*` и другие DB snapshots;
- `data/database.json`;
- `uploads/**` (создана только пустая `uploads/public/.gitkeep`);
- `node_modules/**`;
- backup/log/runtime директории;
- `server.py` legacy;
- любые production credentials/session dumps.

После сборки текстовые файлы дополнительно проверяются на типовые секреты и персональные email/token patterns. Публичный домен `xnight.online` и публичные CDN URL не считаются секретами.
