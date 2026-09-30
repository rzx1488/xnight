# XNight

Messenger and social platform. Node.js server, vanilla-JS front-end, one JSON document for storage.
Live at [xnight.online](https://xnight.online).

## Run locally

```bash
npm ci
cp .env.example .env     # fill in SMTP_USER / SMTP_PASS, set DB_FILE=./data/database.json
cp database.example.json data/database.json
npm start                # http://localhost:8000
```

## Workflow (GitHub)

- Work in a branch, open a PR to `main`. CI (`.github/workflows/ci.yml`) checks syntax, boots the server, audits dependencies.
- Merge to `main` → `deploy.yml` syncs the code to the VPS, runs `npm ci`, restarts the `xnight` service, and health-checks https://xnight.online.
- Server state (`.env`, `data/`, `uploads/`) lives on the VPS and is never overwritten by a deploy.

Repository secrets used by the deploy: `DEPLOY_HOST`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`.

## Server

One-time setup: `deploy/bootstrap.sh`. Service unit: `deploy/xnight.service`. nginx: `deploy/nginx-xnight.online.conf`.
Logs: `journalctl -u xnight -f`.

## Layout

```
server.js        HTTP + WebSocket entry point
lib/             config, db, crypto, sessions, mailer, websocket, casino, gifts, middleware
routes/          auth, social, shop, market, casino, premium, admin, numbers, soundlarp, xnight
*.html, *.js/css front-end (app.html is the main SPA)
data/            database.json (server state, git-ignored)
uploads/public/  user media (git-ignored)
```
