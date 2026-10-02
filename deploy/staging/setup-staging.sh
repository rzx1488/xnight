#!/usr/bin/env bash
#
# Raise an isolated XNight staging instance for security testing.
#
# It runs the current production code on port 8001 with its OWN empty,
# seeded database and its own uploads/cache — no real user data. It listens
# on 127.0.0.1 only, so it is reachable from the server (and tools such as
# Strix running on it) but never from the public internet.
#
# Run as root on the VPS:  bash deploy/staging/setup-staging.sh
# Re-running refreshes the code and restarts; it never touches production.
set -euo pipefail

SRC=/opt/xnight
DST=/opt/xnight-staging
PORT=8001

[ -d "$SRC" ] || { echo "Production dir $SRC not found"; exit 1; }
id xnight >/dev/null 2>&1 || { echo "User 'xnight' not found"; exit 1; }

echo "==> Syncing code from $SRC to $DST (code only, not data)"
mkdir -p "$DST"
rsync -a --delete \
  --exclude 'data/' \
  --exclude 'uploads/' \
  --exclude 'ext-cache/' \
  --exclude '.git/' \
  --exclude '.env' \
  "$SRC/" "$DST/"

echo "==> Seeding a fresh staging database (no real users)"
mkdir -p "$DST/data" "$DST/uploads/public"
if [ ! -f "$DST/data/database.json" ]; then
  if [ -f "$DST/database.example.json" ]; then
    cp "$DST/database.example.json" "$DST/data/database.json"
  else
    echo '{"users":[],"posts":[],"comments":[],"publics":[]}' > "$DST/data/database.json"
  fi
fi

if [ ! -f "$DST/.env" ]; then
  echo "==> Writing staging .env"
  SALT=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  cat > "$DST/.env" <<ENV
PORT=$PORT
HOST=127.0.0.1
PUBLIC_URL=http://127.0.0.1:$PORT
DB_FILE=$DST/data/database.json
EXT_CACHE_DIR=$DST/data/ext-cache
TRUST_PROXY=loopback
PASSWORD_SALT=$SALT
NODE_ENV=production
RATE_LIMIT_ENABLED=false
SMTP_ENABLED=false
ADMIN_IDS=
OWNER_LOGINS=
ENV
fi

echo "==> Permissions"
chown -R xnight:xnight "$DST"

echo "==> Installing systemd service"
cp "$DST/deploy/staging/xnight-staging.service" /etc/systemd/system/xnight-staging.service
systemctl daemon-reload
systemctl enable xnight-staging >/dev/null 2>&1 || true
systemctl restart xnight-staging

sleep 2
echo "==> Health check"
if curl -fsS "http://127.0.0.1:$PORT/" -o /dev/null; then
  echo "OK: staging is up on http://127.0.0.1:$PORT (local only)"
else
  echo "Staging did not answer yet; check: journalctl -u xnight-staging -n 50 --no-pager"
  exit 1
fi
