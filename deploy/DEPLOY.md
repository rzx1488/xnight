# Deploying the Node.js server

The Python server (`server.py`) and the Node.js server are interchangeable from
the front-end's point of view, but **not** from the database's: the Node version
adds a `sessions` collection and persists the audit log and reports, which the
Python version knows nothing about. Rolling back after users have signed in is
therefore possible, but their sessions will be ignored and they will have to log
in again.

Read the whole file before starting. The rollback procedure is at the bottom.

---

## 1. What changes for users

Everything on the site looks and behaves the same. One thing is unavoidable:

**Every logged-in user is signed out once.** Authority now comes from a session
token, and existing browsers have no token. `auth-client.js` detects that and
clears the stale session, so the visitor lands on the login screen instead of a
dashboard where every request fails. Passwords and paired authenticator apps are
unaffected — the hashing and TOTP implementations are byte-compatible with the
Python versions and this is covered by 104 automated checks.

---

## 2. Prerequisites on the server

```bash
node --version    # must be >= 18
```

If Node is missing:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
```

---

## 3. Back up first

The database is the only irreplaceable thing on the box.

```bash
cd /root/NightWare
cp database.json /root/database.json.pre-node.$(date +%F-%H%M)
ls -la /root/database.json.pre-node.*
```

---

## 4. Install the application

Upload the project to `/root/LarpSpace` (or keep `/root/NightWare` and adjust the
paths below consistently). Do not copy `node_modules` from a Windows machine —
install on the server instead.

```bash
cd /root/LarpSpace
npm ci --omit=dev        # exact versions from package-lock.json
```

Copy the live database across:

```bash
cp /root/NightWare/database.json /root/LarpSpace/database.json
```

---

## 5. Configure secrets

The SMTP password used to sit in the source. It now comes from the environment.

```bash
cd /root/LarpSpace
cp .env.example .env
chmod 600 .env           # readable only by root
nano .env
```

At minimum set:

```
PORT=8000
PUBLIC_URL=https://xlarp.online
SMTP_USER=<the gmail address>
SMTP_PASS=<the gmail app password>
SMTP_FROM=Larp Security <the gmail address>
```

Leave `PASSWORD_SALT=larp_salt_v1` exactly as it is. Changing it invalidates
every stored password.

> The old Gmail app password is committed in the git history of `server.py` and
> was readable over HTTP for as long as the Python server ran (`GET /server.py`
> returned the source). Treat it as compromised: revoke it in the Google account
> and generate a new one.

---

## 6. Verify before switching over

Run the test suite on the server, against a copy — it never touches the real
database, but confirm that for yourself first:

```bash
cd /root/LarpSpace
npm test
```

Expect `387 checks total, 0 failed`.

Then start the new server on a spare port, with the old one still serving
traffic:

```bash
PORT=8010 node server.js
```

In another shell:

```bash
curl -s localhost:8010/api/health | head -c 400
curl -s -o /dev/null -w '%{http_code}\n' localhost:8010/app
curl -s -o /dev/null -w '%{http_code}\n' localhost:8010/database.json   # must be 404
```

The last one matters: on the Python server `GET /database.json` returned every
password hash, e-mail address and TOTP secret in the system. It must be 404 now.

Stop the test instance with Ctrl-C.

---

## 7. Cut over

```bash
# stop the Python server
pkill -f 'python3 server.py'

# install the unit and the log directory
mkdir -p /var/log/larpspace
cp /root/LarpSpace/deploy/larpspace.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now larpspace
systemctl status larpspace --no-pager
```

Watch the first few seconds of the log:

```bash
journalctl -u larpspace -f
# or: tail -f /var/log/larpspace/server.log
```

A healthy start prints the user/post counts and warns about nothing.

---

## 8. Update nginx

The current config works as-is, but it does not forward the client IP, which the
rate limiter needs, and it does not raise `client_max_body_size`, so a large
avatar upload fails with 413.

```bash
cp /etc/nginx/sites-available/xlarp.online /root/nginx-xlarp.backup
cp /root/LarpSpace/deploy/nginx-xlarp.online.conf /etc/nginx/sites-available/xlarp.online
nginx -t
systemctl reload nginx
```

`nginx -t` must pass before the reload. If it fails, restore the backup.

---

## 9. Confirm the live site

```bash
curl -s https://xlarp.online/api/health
curl -s -o /dev/null -w '%{http_code}\n' https://xlarp.online/database.json   # 404
curl -s -o /dev/null -w '%{http_code}\n' https://xlarp.online/.env            # 404
```

Then in a browser: log in, send a message, post something, open the admin panel.

---

## Operating notes

**Restart** — safe at any time; the shutdown handler flushes pending writes
before exiting.

```bash
systemctl restart larpspace
```

**Force a flush** without restarting (useful right before a backup):

```bash
curl -s -X POST https://xlarp.online/api/admin/flush \
     -H "x-session-token: <an admin token>"
```

**Health and counters:**

```bash
curl -s https://xlarp.online/api/health
curl -s https://xlarp.online/api/admin/stats -H "x-session-token: <admin token>"
```

**Backups.** The server keeps `database.json.bak` plus three rotating snapshots
(`database.json.1` … `.3`) and recovers from them automatically if the primary
file is truncated. That protects against a crash mid-write, not against disk
loss — keep an off-box copy:

```bash
0 4 * * * cd /root/LarpSpace && cp database.json /root/backups/db-$(date +\%F).json
```

---

## Rollback

The Python server is still on disk and still works. Its only blind spot is the
new collections in the document, which it ignores.

```bash
systemctl stop larpspace
systemctl disable larpspace

cp /root/LarpSpace/database.json /root/NightWare/database.json
cd /root/NightWare
nohup python3 server.py > server.log 2>&1 &

cp /root/nginx-xlarp.backup /etc/nginx/sites-available/xlarp.online
nginx -t && systemctl reload nginx
```

Users are signed out again on the way back, because the Python server does not
understand session tokens. Everything else — accounts, posts, messages, balances
— carries over untouched.

Note that rolling back also restores the two problems that motivated this work:
the database becomes web-readable again, and any request carrying
`{"adminLogin": "larp"}` regains full administrative access.
