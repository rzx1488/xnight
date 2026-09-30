#!/usr/bin/env bash
# One-time server setup (Ubuntu 24.04). Run as root ON THE SERVER:
#   bash bootstrap.sh "<deploy ssh public key>"
set -euo pipefail
PUBKEY="${1:?usage: bootstrap.sh "<ssh public key for GitHub Actions>"}"

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y rsync

id xnight >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/xnight --shell /bin/bash xnight
install -d -o xnight -g xnight -m 755 /opt/xnight /opt/xnight/data /opt/xnight/uploads /opt/xnight/uploads/public

# GitHub Actions logs in as `xnight` with this key
install -d -o xnight -g xnight -m 700 /home/xnight/.ssh
grep -qxF "$PUBKEY" /home/xnight/.ssh/authorized_keys 2>/dev/null || echo "$PUBKEY" >> /home/xnight/.ssh/authorized_keys
chown xnight:xnight /home/xnight/.ssh/authorized_keys; chmod 600 /home/xnight/.ssh/authorized_keys

# The only privileged thing the deploy user may do
echo 'xnight ALL=(root) NOPASSWD: /usr/bin/systemctl restart xnight, /usr/bin/systemctl is-active xnight' > /etc/sudoers.d/xnight-deploy
chmod 440 /etc/sudoers.d/xnight-deploy; visudo -cf /etc/sudoers.d/xnight-deploy

# .env with generated secrets, created once and never overwritten
if [ ! -f /opt/xnight/.env ]; then
  {
    echo "PORT=8000"; echo "HOST=127.0.0.1"; echo "PUBLIC_URL=https://xnight.online"
    echo "DB_FILE=/opt/xnight/data/database.json"; echo "TRUST_PROXY=loopback"
    echo "PASSWORD_SALT=$(openssl rand -hex 16)"
    echo "ADMIN_IDS=1"; echo "SMTP_USER="; echo "SMTP_PASS="; echo "EXPOSE_EMAIL_CODES=false"
  } > /opt/xnight/.env
  chown xnight:xnight /opt/xnight/.env; chmod 600 /opt/xnight/.env
fi
[ -f /opt/xnight/data/database.json ] || { echo '{"users":[],"posts":[],"comments":[],"publics":[],"notifications":[],"directMessages":[],"shop_items":[],"auditLogs":[],"reports":[],"sessions":[],"feedConfig":{"timeDecayWeight":1,"likeWeight":2,"commentWeight":3,"randomFactor":0.5,"spamPenalty":5}}' > /opt/xnight/data/database.json; chown xnight:xnight /opt/xnight/data/database.json; }
echo "bootstrap ok"
