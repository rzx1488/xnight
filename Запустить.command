#!/bin/bash
# Двойной клик — запускает сайт на http://localhost:8000 и открывает казино.
cd "$(dirname "$0")"
if lsof -nP -iTCP:8000 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Сайт уже запущен на http://localhost:8000 — открываю в браузере."
  open "http://localhost:8000/casino"
  exit 0
fi
[ -d node_modules ] || npm ci
(sleep 2 && open "http://localhost:8000/casino") &
node server.js
