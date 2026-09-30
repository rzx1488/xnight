# LarpSpace

Messenger and social platform. Node.js server, vanilla-JS single-page front-end,
one JSON document for storage.

Live at [xlarp.online](https://xlarp.online).

## Running it

```bash
npm ci
cp .env.example .env    # then fill in SMTP_USER / SMTP_PASS
npm start               # listens on :8000
```

```bash
npm test                # 387 checks across 6 suites
```

Deployment, cut-over and rollback: [`deploy/DEPLOY.md`](deploy/DEPLOY.md).

## Layout

```
server.js              HTTP + WebSocket entry point, static/SPA routing
auth-client.js         browser shim: attaches the session token to requests

lib/
  config.js            all configuration, read from the environment
  env.js               minimal .env loader
  db.js                in-memory document + coalesced atomic writes
  crypto.js            PBKDF2 passwords, TOTP, session tokens
  sessions.js          issue / resolve / revoke session tokens
  mailer.js            SMTP and verification codes
  helpers.js           response sanitising, handle lookups, audit log
  websocket.js         authenticated sockets, scoped delivery, presence
  log.js               levelled logger
  middleware/
    auth.js            requireAuth / requireAdmin / requireSelfOrAdmin
    rateLimit.js       sliding-window limiter per client IP
    staticGuard.js     keeps the database and source off the public web
    errors.js          consistent JSON errors

routes/
  auth.js              login, registration, 2FA, magic links, QR, sessions
  social.js            posts, comments, follows, messages, channels
  shop.js              catalogue, purchases, gifts
  admin.js             moderation, reports, feed config, diagnostics

app.html               the entire front-end (1 MB, inline JS)
index.html             landing page
database.json          the data (git-ignored)
```

## How it works

**Storage.** `database.json` is read once at boot and kept in memory. Handlers
mutate the live object and call `db.save()`, which marks it dirty; a timer
flushes to disk at most every 750 ms via a temp file and an atomic rename,
keeping a `.bak` and three rotating snapshots. A document that has lost all its
users is never written, and a truncated primary file is recovered from the
backup or a snapshot on the next start.

**Authentication.** A successful login returns an opaque token; the server stores
only its SHA-256 digest. Requests identify themselves with `x-session-token`.
Passwords use PBKDF2-SHA256 with the original salt and iteration count, so
records written by the previous Python server still validate.

**Authorisation.** `requireAuth` resolves the token into `req.user`; every
mutating route derives identity from it rather than from the request body. A post
is attributed to the session user, a message sender is overwritten with the
session user, and `/api/admin/*` requires `req.user.isAdmin`.

**WebSocket.** The upgrade carries the same token (`/ws?token=…`, or a later
`auth` frame). Direct messages, read receipts, gift alerts and notifications are
delivered only to the accounts involved.

**Front-end.** `app.html` is served byte-for-byte as it always was. `auth-client.js`
loads first and wraps `fetch`, `sendBeacon` and `WebSocket` to carry the token,
capture it from login responses, and sign the user out on a 401. The token lives
under its own `localStorage` key because the app overwrites its cached session
object every three seconds.

## Configuration

Everything is environment-driven; see [`.env.example`](.env.example) for the full
list with comments. The ones that matter:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | listen port |
| `PUBLIC_URL` | `https://xlarp.online` | used to build magic links |
| `SMTP_USER`, `SMTP_PASS` | — | verification e-mail; codes cannot be sent without them |
| `PASSWORD_SALT` | `larp_salt_v1` | **do not change** — invalidates every password |
| `SESSION_TTL_MS` | 30 days | session lifetime |
| `REQUIRE_AUTH` | `true` | `false` accepts a body-supplied login; migration only |
| `SCOPE_DIRECT_MESSAGES` | `true` | send each client only its own messages |
| `RATE_LIMIT_*` | see file | per-IP request budgets |
| `EXPOSE_EMAIL_CODES` | `false` | returns codes in the API response; development only |

## Tests

```bash
npm test                # everything
npm run test:parity     # just the Python compatibility vectors
npm run vectors         # regenerate them from the reference implementation
```

Each suite boots the real server against a throwaway copy of the project in the
system temp directory, so the live database is never touched.

| Suite | Covers |
| --- | --- |
| `t5_parity.js` | password hashes and TOTP codes match Python exactly |
| `t1_auth.js` | login, 2FA, magic links, QR, sessions, privilege boundaries |
| `t2_social.js` | posts, comments, follows, messages, channels, shop economy |
| `t3_infra.js` | WebSocket scoping, rate limits, static guard, durability |
| `t4_shutdown.js` | write coalescing, snapshot rotation, crash recovery |
| `t6_shim.js` | the browser shim, against stubbed browser APIs |

## Notes for whoever works on this next

- `app.html` is 13.5k lines with all JS inline and every function global. There is
  no build step. Changes to it are surgical by necessity.
- The front-end still trusts its cached `isAdmin` flag for showing admin controls.
  That is cosmetic — the server enforces the real check — but a spoofed local
  session will render buttons whose requests then fail with 403.
- `/api/db` returns the whole document (minus other people's messages and
  e-mails) every three seconds. It works at the current scale and is the next
  thing worth changing if the user count grows.
- `server.py` is kept for reference and as the rollback target. It is not run.
