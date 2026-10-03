'use strict';

// .env must load before lib/config is required.
require('./lib/env').load();

const express = require('express');
const cors = require('cors');
const http = require('http');
const path = require('path');
const fs = require('fs');

const config = require('./lib/config');
const log = require('./lib/log');
const db = require('./lib/db');
const helpers = require('./lib/helpers');
const sessions = require('./lib/sessions');
const mailer = require('./lib/mailer');
const ws = require('./lib/websocket');
const media = require('./lib/media');
const giftsApi = require('./lib/giftsApi');

const auth = require('./lib/middleware/auth');
const staticGuard = require('./lib/middleware/staticGuard');
const fastStatic = require('./lib/middleware/fastStatic');
const { errorHandler } = require('./lib/middleware/errors');

const authRoutes = require('./routes/auth');
const socialRoutes = require('./routes/social');
const shopRoutes = require('./routes/shop');
const marketRoutes = require('./routes/market');
const adminRoutes = require('./routes/admin');
const xnightRoutes = require('./routes/xnight');
const casinoRoutes = require('./routes/casino');
const numbersRoutes = require('./routes/numbers');
const premiumRoutes = require('./routes/premium');
const soundlarpRoutes = require('./routes/soundlarp');

const ROOT = config.root;
const APP_HTML = path.join(ROOT, 'app.html');

const app = express();

// Correct client IPs behind nginx — the rate limiter depends on this.
// Only a proxy on this machine (nginx) may set the client address. With
// `true`, the left-most X-Forwarded-For entry — which the client writes —
// became req.ip, so rate limits could be dodged with a made-up header.
app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');

// ---------------------------------------------------------------------------
// Global middleware
// ---------------------------------------------------------------------------

// The API is only ever called by our own front-end, so the allow-list is the
// site's own origins. `*` was worse than it looks: a copy of the front-end
// hosted anywhere could drive the real API with a token it had obtained,
// because the browser would hand it the response.
app.use(cors({
  origin: (origin, callback) => {
    // No Origin header: same-origin navigation, curl, a native app. CORS has
    // nothing to decide here.
    if (!origin) return callback(null, true);
    if (config.cors.allowAll) return callback(null, true);
    if (config.cors.origins.includes(origin)) return callback(null, true);

    log.warn(`cors: refused origin ${origin}`);
    // Refuse by omitting the header rather than raising: an error here becomes
    // a 500, which reads as a server fault instead of a blocked origin.
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', config.auth.headerName, 'Authorization'],
  exposedHeaders: ['Retry-After'],
}));

app.use(express.json({ limit: config.uploads.bodyLimit }));
app.use(express.urlencoded({ extended: true, limit: config.uploads.bodyLimit }));

// sendBeacon posts text/plain; parse it so /heartbeat_offline receives a body.
app.use(express.text({ type: ['text/plain'], limit: '64kb' }));
app.use((req, res, next) => {
  if (typeof req.body === 'string' && req.body.length) {
    try {
      req.body = JSON.parse(req.body);
    } catch (e) {
      req.body = {};
    }
  }
  next();
});

app.use((req, res, next) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  // The front-end relies on inline scripts and handlers, so scripts cannot be
  // locked down yet; this still blocks plugins, <base> hijacking and framing.
  res.set('Content-Security-Policy', "object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'");
  next();
});

// Resolve the session token into req.user for every request.
app.use(auth.attachUser);

// Gift art, fonts and QR codes through our domain (see lib/extProxy.js).
app.use('/ext', require('./lib/extProxy').router());

// Compress larger JSON responses (/api/db is the big one).
app.use('/api', fastStatic.compressJson());

if (config.log.requests) {
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) return next();
    const started = Date.now();
    res.on('finish', () => {
      const who = req.user ? helpers.normHandle(req.user.login) : '-';
      log.debug(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - started}ms user=${who}`);
    });
    return next();
  });
}

// ---------------------------------------------------------------------------
// Read-only API
// ---------------------------------------------------------------------------
app.get('/api/db', (req, res) => {
  const payload = helpers.buildDbResponse(req.user);

  // Reflect live presence without waiting for the next DB write.
  const now = Date.now();
  for (const u of payload.users) {
    // lastSeen === null means the viewer may not see this user's presence.
    const on = u.lastSeen !== null && ws.isOnline(u.login);
    if (on) u.lastSeen = now;
    u.isOnline = on;
  }

  // Lets the client establish its realtime baseline during the one initial
  // full load. Later visibility/reconnect checks use /api/revisions instead of
  // downloading this document again.
  payload.revisions = ws.revisionSnapshot();
  res.json(payload);
});

app.get('/api/revisions', (req, res) => {
  res.json(ws.revisionSnapshot());
});

app.get('/api/users/:handle', (req, res) => {
  const user = helpers.findUserByAnyHandle(req.params.handle);
  if (!user) return res.status(404).json({ error: 'Пользователь не найден', code: 'not_found' });

  const viewerLogin = req.user ? helpers.normHandle(req.user.login) : '';
  const targetLogin = helpers.normHandle(user.login);
  const payload = viewerLogin && viewerLogin === targetLogin
    ? helpers.sanitizeSelf(user)
    : helpers.sanitizeUser(user, req.user);

  payload.isOnline = payload.lastSeen !== null && ws.isOnline(user.login);
  if (payload.isOnline) payload.lastSeen = Date.now();
  return res.json({ user: payload, revision: ws.revisionSnapshot().users });
});

app.get('/api/posts/:id', (req, res) => {
  const post = db.get().posts.find((p) => String(p.id) === String(req.params.id));
  if (!post) return res.status(404).json({ error: 'Пост не найден', code: 'not_found' });
  return res.json({ post, revision: ws.revisionSnapshot().posts });
});

app.get('/api/publics/:id', (req, res) => {
  const pub = db.get().publics.find((p) => String(p.id) === String(req.params.id));
  if (!pub) return res.status(404).json({ error: 'Паблик не найден', code: 'not_found' });
  return res.json({ public: pub, revision: ws.revisionSnapshot().publics });
});

app.get('/api/notifications', (req, res) => {
  if (!req.user) return res.json({ notifications: [], revision: ws.revisionSnapshot().notifications });
  const me = helpers.normHandle(req.user.login);
  const notifications = db.get().notifications.filter((n) => helpers.normHandle(n.targetUser) === me);
  return res.json({ notifications, revision: ws.revisionSnapshot().notifications });
});

app.get('/api/users', (req, res) => {
  const doc = db.get();
  res.json(doc.users.map((u) => helpers.sanitizeUser(u, req.user)));
});

app.get('/api/posts', (req, res) => {
  res.json(db.get().posts);
});

app.get('/api/publics', (req, res) => {
  res.json(db.get().publics);
});

app.get('/api/online', (req, res) => {
  res.json({
    online: ws.onlineHandles().filter((h) => helpers.canSeeOnline(helpers.findUserByLogin(h), req.user)),
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    uptimeSeconds: Math.round(process.uptime()),
    smtp: mailer.isConfigured(),
    authRequired: config.auth.require,
    db: { users: db.get().users.length, dirty: db.isDirty() },
  });
});

// ---------------------------------------------------------------------------
// Routers
// ---------------------------------------------------------------------------
app.use('/api/admin', require('./routes/staff'));
app.use('/api/admin', adminRoutes);
app.use('/api', casinoRoutes);
app.use('/api', numbersRoutes);
app.use('/api', premiumRoutes);
app.use('/api', soundlarpRoutes);
app.use('/api', xnightRoutes);
app.use('/api', require('./routes/topup'));
app.use('/api', require('./routes/stories'));
app.use('/api', require('./routes/extras'));
app.use('/api', shopRoutes);
app.use('/api', marketRoutes);
app.use('/api', authRoutes);
app.use('/api', socialRoutes);

app.all(/^\/api\//, (req, res) => {
  res.status(404).json({ error: `Endpoint not found: ${req.path}`, code: 'not_found' });
});

// ---------------------------------------------------------------------------
// Static assets and SPA routing
//
// The front-end is served verbatim: app.html and every asset are byte-identical
// to what the Python server delivered.
// ---------------------------------------------------------------------------
function sendApp(req, res) {
  if (fastStatic.sendText(req, res, APP_HTML)) return;
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(APP_HTML);
}


// ---------------------------------------------------------------------------
// Search engines: ownership files and meta tags from .env
// ---------------------------------------------------------------------------
const SEO_FILE_RE = /^(yandex_[a-f0-9]{8,40}|google[a-f0-9]{8,40})\.html$/i;
app.get('/:file', (req, res, next) => {
  const file = String(req.params.file || '');
  if (!SEO_FILE_RE.test(file)) return next();
  const { yandexFile, googleFile } = config.seo;
  res.type('html').set('Cache-Control', 'no-cache');
  if (yandexFile && file === yandexFile) {
    const code = file.replace(/^yandex_/i, '').replace(/\.html$/i, '');
    return res.send(`<html>\n    <head>\n        <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">\n    </head>\n    <body>Verification: ${code}</body>\n</html>\n`);
  }
  if (googleFile && file === googleFile) {
    return res.send(`google-site-verification: ${file}`);
  }
  return next();
});

// The landing page gets the verification meta tags when they are configured.
const INDEX_HTML = path.join(ROOT, 'index.html');
app.get(['/', '/index.html'], (req, res, next) => {
  const { yandexMeta, googleMeta } = config.seo;
  if (!yandexMeta && !googleMeta) return next();
  let html;
  try { html = fs.readFileSync(INDEX_HTML, 'utf-8'); } catch (e) { return next(); }
  const safe = (v) => String(v).replace(/[^A-Za-z0-9_\-]/g, '');
  const tags = [
    yandexMeta ? `<meta name="yandex-verification" content="${safe(yandexMeta)}">` : '',
    googleMeta ? `<meta name="google-site-verification" content="${safe(googleMeta)}">` : '',
  ].filter(Boolean).join('\n  ');
  res.type('html').set('Cache-Control', 'no-cache').send(html.replace('</head>', `  ${tags}\n</head>`));
});

app.get(['/app', '/login', '/register'], (req, res) => sendApp(req, res));

// Casino pages. Both are static shells; every action goes through /api/casino,
// and the admin page's data is only returned to administrators.
app.get('/casino', (req, res) => fastStatic.sendText(req, res, path.join(ROOT, 'casino.html')) || res.sendFile(path.join(ROOT, 'casino.html')));
app.get('/casino/admin', (req, res) => fastStatic.sendText(req, res, path.join(ROOT, 'casino-admin.html')) || res.sendFile(path.join(ROOT, 'casino-admin.html')));
app.get(/^\/@/, (req, res) => sendApp(req, res));
// «Войти через xnight» consent screen for Soundlarp (connect.html + /api/connect/soundlarp).
app.get('/connect/soundlarp', (req, res) => fastStatic.sendText(req, res, path.join(ROOT, 'connect.html')) || res.status(404).end());

app.get('/favicon.ico', (req, res) => {
  const logoPath = path.join(ROOT, 'logo.png');
  if (fs.existsSync(logoPath)) {
    return res.sendFile(logoPath);
  }
  return res.status(204).end();
});

// XNIGHT_DESKTOP_RELEASES_V34
// Dedicated public directory for Electron auto-updater artifacts. It is mounted
// before staticGuard so .exe/.blockmap/.yml files can be served, while the rest
// of the project remains protected.
const DESKTOP_RELEASES_DIR = path.join(ROOT, 'desktop-releases');
try { fs.mkdirSync(DESKTOP_RELEASES_DIR, { recursive: true }); } catch (e) { /* best effort */ }
// Stable download links that resolve to the current installer, so the UI can
// link to /download/<platform> without knowing the versioned file name.
app.get('/download/:platform', (req, res) => {
  const plat = String(req.params.platform || '').toLowerCase();
  const read = (p) => { try { return fs.readFileSync(path.join(DESKTOP_RELEASES_DIR, p), 'utf8'); } catch (e) { return ''; } };
  try {
    if (plat === 'android') {
      const j = JSON.parse(read('android/latest.json') || '{}');
      if (j && j.url) return res.redirect(302, j.url);
    } else if (plat === 'windows' || plat === 'win') {
      const m = read('latest.yml').match(/path:\s*(.+)/);
      if (m) return res.redirect(302, '/desktop/' + encodeURIComponent(m[1].trim()));
    } else if (plat === 'mac' || plat === 'macos') {
      let files = [];
      try { files = fs.readdirSync(DESKTOP_RELEASES_DIR); } catch (e) { files = []; }
      // Prefer a .dmg (arm64 first), then any .zip.
      const dmg = files.filter((n) => n.endsWith('.dmg')).sort((a, b) => (b.includes('arm64') - a.includes('arm64')))[0];
      const zip = files.filter((n) => n.endsWith('.zip'))[0];
      const pick = dmg || zip;
      if (pick) return res.redirect(302, '/desktop/' + encodeURIComponent(pick));
    }
  } catch (e) { /* fall through */ }
  res.status(404).type('html').send('<!doctype html><meta charset=utf-8><body style="font-family:system-ui;background:#07070c;color:#f3f2fa;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h2>Сборка скоро</h2><p>Приложение для этой платформы ещё готовится. Загляните позже.</p><a style="color:#8b7bff" href="/app">Вернуться в XNight</a></div>');
});

app.use('/desktop', express.static(DESKTOP_RELEASES_DIR, {
  index: false,
  etag: false,
  lastModified: false,
  dotfiles: 'deny',
  setHeaders: (res) => res.set('Cache-Control', 'no-cache, no-store, must-revalidate'),
}));

// Public media uses content-hashed names, so it is safe to cache for a year.
// This mount is intentionally before staticGuard; only files written under the
// dedicated uploads/public directory can pass through it.
app.use('/uploads/public', express.static(media.PUBLIC_UPLOADS_DIR, {
  index: false,
  etag: true,
  lastModified: true,
  dotfiles: 'deny',
  maxAge: '365d',
  immutable: true,
  setHeaders: (res) => res.set('Cache-Control', 'public, max-age=31536000, immutable'),
}));

// Block the database, the server source, .env and everything else in the
// project directory that is not a front-end asset. Must precede express.static.
app.use(staticGuard.guard);

// Text assets: compressed, cached in memory, ETag/304. Binary assets: a day of
// browser cache with revalidation (set here, kept by express.static below).
app.use(fastStatic.staticFiles(ROOT));

app.use(express.static(ROOT, {
  index: 'index.html',
  etag: true,
  lastModified: true,
  dotfiles: 'deny',
  setHeaders: (res) => {
    if (!/max-age=\d+/.test(String(res.getHeader('Cache-Control') || ''))) res.set('Cache-Control', 'no-cache');
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
  },
}));

// Extension-less unknown paths fall through to the SPA.
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();

  let reqPath;
  try {
    reqPath = decodeURIComponent(req.path);
  } catch (e) {
    reqPath = req.path;
  }

  if (path.extname(reqPath)) return next();
  if (fs.existsSync(path.join(ROOT, reqPath))) return next();
  return sendApp(req, res);
});

app.use(errorHandler);

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
const server = http.createServer(app);
const wss = ws.setup(server);

db.load();
require('./lib/support').ensureSupportUser();
require('./lib/roles').applyAtBoot();
require('./lib/sanitizeDb').run();
sessions.sweep();

// Shared Crash rounds run on a server clock; start after the database is loaded.
require('./lib/casinoCrash').start();

// Warm the third-party Telegram gift attribute tables in the background. This
// removes the 0-6s cold-start wait from the first upgrade preview without
// delaying server startup.
setTimeout(() => {
  giftsApi.warmAttributeTables(db.get().shop_items).catch((e) => {
    log.warn(`gift cache warm-up failed: ${e.message}`);
  });
}, 1200).unref();

// Periodic maintenance: prune expired sessions and flush pending writes.
const maintenance = setInterval(() => {
  sessions.sweep();
  db.flush();
}, 10 * 60 * 1000);
if (typeof maintenance.unref === 'function') maintenance.unref();

function startupBanner() {
  const stats = db.getStats();
  log.info(`XNight server listening on http://${config.host}:${config.port}`);
  log.info(`  env=${config.env}  authRequired=${config.auth.require}  `
    + `rateLimit=${config.rateLimit.enabled}`);
  log.info(`  db: ${stats.users} users, ${stats.posts} posts, ${stats.publics} publics, `
    + `${stats.directMessages} messages, ${stats.sessions} sessions`);

  if (!mailer.isConfigured()) {
    log.warn('  SMTP is not configured — e-mail verification codes cannot be sent. '
      + 'Set SMTP_USER / SMTP_PASS in .env');
  }
  if (!config.auth.require) {
    log.warn('  REQUIRE_AUTH=false — requests may authenticate with a body login. '
      + 'Do not run this way in production.');
  }
}

if (require.main === module) {
  server.listen(config.port, config.host, startupBanner);
}

// ---------------------------------------------------------------------------
// Graceful shutdown — never lose a pending write.
// ---------------------------------------------------------------------------
let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info(`${signal} received — flushing database and closing`);

  clearInterval(maintenance);
  db.flush();

  server.close(() => {
    log.info('server closed');
    process.exit(0);
  });
  // Open websockets and keep-alive sockets would hold server.close() open
  // until the 8s timeout (8s of downtime on every deploy).
  try { for (const client of wss.clients) client.terminate(); wss.close(); } catch (e) { /* ignore */ }
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  setTimeout(() => { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); }, 1500).unref();

  // Do not hang forever on lingering keep-alive sockets.
  setTimeout(() => {
    log.warn('forced exit after shutdown timeout');
    process.exit(0);
  }, 8000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('uncaughtException', (err) => {
  log.error(`uncaught exception: ${err && err.stack ? err.stack : err}`);
  db.flush();
});

process.on('unhandledRejection', (reason) => {
  log.error(`unhandled rejection: ${reason && reason.stack ? reason.stack : reason}`);
});

module.exports = { app, server };
