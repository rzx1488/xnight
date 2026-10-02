# Staging for security testing

An isolated copy of XNight for pentesting, so the live site and real users are
never touched.

- Runs the production code on **port 8001** with its **own empty, seeded
  database** and its own uploads/cache.
- Listens on **127.0.0.1 only** — reachable from the server (and tools running
  on it) but not from the public internet, and with no SSL/DNS to set up.
- Rate limiting and e-mail are off so a scanner is not throttled.

## 1. Raise staging (on the server, as root)

```bash
cd /opt/xnight
git pull            # get deploy/staging/*
bash deploy/staging/setup-staging.sh
```

Re-run the script any time to refresh staging to the latest code. It never
touches `/opt/xnight` (production).

Manage it like any service:

```bash
systemctl status xnight-staging
journalctl -u xnight-staging -n 50 --no-pager
systemctl stop xnight-staging     # when you are done
```

Seed a staging admin if a test needs one:

```bash
cd /opt/xnight-staging
sudo -u xnight DB_FILE=/opt/xnight-staging/data/database.json \
  node scripts/create-account.js pentest 'Passw0rd!x'
```

## 2. Point Strix at it (Docker required)

Strix needs Docker and an LLM API key — both are yours to provide.

```bash
# Docker (Ubuntu)
curl -fsSL https://get.docker.com | sh

# Strix
pipx install strix-agent   # or: pip install strix-agent
export STRIX_LLM="openai/gpt-4o"      # the model Strix should drive
export LLM_API_KEY="sk-..."           # your key

# Run against staging only — never the public site
strix --target http://127.0.0.1:8001
```

Findings come back from Strix; fix them in the repo and deploy through the
normal PR flow. Do **not** run Strix against https://xnight.online.

## Teardown

```bash
systemctl disable --now xnight-staging
rm -rf /opt/xnight-staging /etc/systemd/system/xnight-staging.service
systemctl daemon-reload
```
