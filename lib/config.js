'use strict';

/**
 * Central configuration.
 *
 * Every value can be overridden through environment variables (or a .env file
 * loaded by lib/env.js). Secrets must NEVER be hard-coded here — the previous
 * Python implementation embedded the Gmail app password directly in the source,
 * which is why this module exists.
 */

const path = require('path');

function bool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function int(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function list(value, fallback) {
  if (!value) return fallback;
  return String(value)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

const ROOT = path.join(__dirname, '..');

const config = {
  root: ROOT,
  port: int(process.env.PORT, 8000),
  host: process.env.HOST || '0.0.0.0',
  publicUrl: (process.env.PUBLIC_URL || 'https://xnight.online').replace(/\/+$/, ''),
  env: process.env.NODE_ENV || 'production',

  db: {
    file: process.env.DB_FILE || path.join(ROOT, 'database.json'),
    // Writes are coalesced: a save marks the DB dirty and the actual disk
    // flush happens at most once per `flushIntervalMs`.
    flushIntervalMs: int(process.env.DB_FLUSH_INTERVAL_MS, 5000),
    // Rotating snapshots kept next to the DB, newest first.
    snapshotCount: int(process.env.DB_SNAPSHOT_COUNT, 3),
  },

  auth: {
    // When false, token checks are logged but not enforced. Useful for a
    // staged rollout where old browser sessions have no token yet.
    require: bool(process.env.REQUIRE_AUTH, true),
    tokenTtlMs: int(process.env.SESSION_TTL_MS, 30 * 24 * 60 * 60 * 1000), // 30 days
    headerName: 'x-session-token',
    pbkdf2Iterations: int(process.env.PBKDF2_ITERATIONS, 100000),
    // Legacy salt from the Python implementation. Changing this invalidates
    // every existing password, so it stays put.
    passwordSalt: process.env.PASSWORD_SALT || 'larp_salt_v1',
    // E-mail one-time codes at login/registration. Off: sign-in is password + (optional) authenticator app.
    emailCodes: bool(process.env.EMAIL_CODES, false),
    magicLinkTtlMs: int(process.env.MAGIC_LINK_TTL_MS, 15 * 60 * 1000),
    qrSessionTtlMs: int(process.env.QR_SESSION_TTL_MS, 5 * 60 * 1000),
    emailCodeTtlMs: int(process.env.EMAIL_CODE_TTL_MS, 15 * 60 * 1000),
    emailResendCooldownMs: int(process.env.EMAIL_RESEND_COOLDOWN_MS, 60 * 1000),
  },

  privacy: {
    // Restrict /api/db so a caller only receives their own direct messages,
    // and only broadcast a DM to the two parties involved.
    scopeDirectMessages: bool(process.env.SCOPE_DIRECT_MESSAGES, true),
    // Strip e-mail addresses of other users from /api/db.
    hideForeignEmails: bool(process.env.HIDE_FOREIGN_EMAILS, true),
  },

  rateLimit: {
    enabled: bool(process.env.RATE_LIMIT_ENABLED, true),
    // Sliding windows per client IP.
    login: { windowMs: 5 * 60 * 1000, max: int(process.env.RATE_LIMIT_LOGIN, 20) },
    register: { windowMs: 60 * 60 * 1000, max: int(process.env.RATE_LIMIT_REGISTER, 10) },
    email: { windowMs: 60 * 60 * 1000, max: int(process.env.RATE_LIMIT_EMAIL, 15) },
    write: { windowMs: 60 * 1000, max: int(process.env.RATE_LIMIT_WRITE, 240) },
  },

  smtp: {
    enabled: bool(process.env.SMTP_ENABLED, true),
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: int(process.env.SMTP_PORT, 465),
    secure: bool(process.env.SMTP_SECURE, true),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'XNight Security <no-reply@xnight.online>',
    // When SMTP is unusable, put the code in the API response so that
    // development environments are not locked out. Never enable in production.
    exposeCodesInResponse: bool(process.env.EXPOSE_EMAIL_CODES, false),
  },

  admin: {
    // Only immutable numeric ids. A handle must never confer privilege: handles
    // are released when an account is deleted and can be registered by anybody,
    // so `ADMIN_LOGINS` amounted to a standing offer of administrator rights to
    // whoever claimed a freed name first.
    ids: list(process.env.ADMIN_IDS, []),
  },

  // Proxies trusted to set X-Forwarded-For: 'loopback' = nginx on this host.
  trustProxy: process.env.TRUST_PROXY || 'loopback',

  // «Войти через xnight» for Soundlarp (see SOUNDLARP_CONNECT_RU.md). Linking
  // is off until SOUNDLARP_CLIENT_SECRET is set — the same value goes to the
  // Soundlarp server, never to a browser.
  soundlarp: {
    clientId: process.env.SOUNDLARP_CLIENT_ID || 'soundlarp',
    clientSecret: process.env.SOUNDLARP_CLIENT_SECRET || '',
    // Where the authorization code may be sent back to (exact origins).
    redirectOrigins: list(process.env.SOUNDLARP_REDIRECT_ORIGINS, [
      'https://soundlarp.online',
      'https://www.soundlarp.online',
      'https://soundlarp.com',
      'https://www.soundlarp.com',
    ]),
    // Soundlarp page that starts linking when the user presses «Привязать» in xnight.
    connectUrl: process.env.SOUNDLARP_CONNECT_URL || 'https://soundlarp.online/connect/xnight',
    // Profile links accepted from Soundlarp (shown on the xnight profile).
    profileOrigins: list(process.env.SOUNDLARP_PROFILE_ORIGINS, [
      'https://soundlarp.online',
      'https://soundlarp.com',
      'https://www.soundlarp.com',
    ]),
  },

  // Search engine ownership checks (Yandex.Webmaster, Google Search Console).
  seo: {
    // File method: the name of the file each service asks you to upload,
    // e.g. yandex_1a2b3c4d5e6f7a8b.html / google1a2b3c4d5e6f7a8b.html
    yandexFile: String(process.env.YANDEX_VERIFICATION_FILE || '').trim(),
    googleFile: String(process.env.GOOGLE_VERIFICATION_FILE || '').trim(),
    // Meta-tag method: the content="" value of the tag each service gives you.
    yandexMeta: String(process.env.YANDEX_VERIFICATION || '').trim(),
    googleMeta: String(process.env.GOOGLE_SITE_VERIFICATION || '').trim(),
  },

  // Balance top-up by request: the user pays by the instructions below and an
  // admin credits the nights by hand (Admin → «Пополнения»).
  topup: {
    rate: Math.max(0.0001, Number(process.env.TOPUP_RATE) || 10), // nights per 1 ₽
    min: int(process.env.TOPUP_MIN, 100),
    max: int(process.env.TOPUP_MAX, 1000000),
    instructions: String(process.env.TOPUP_INSTRUCTIONS || '').replace(/\\n/g, '\n').trim(),
    // Telegram account people pay through (the request opens a chat with it).
    telegram: String(process.env.TOPUP_TELEGRAM || 'enfantduchaos').replace(/^@+/, '').replace(/[^A-Za-z0-9_]/g, ''),
    // Payment methods offered in the top-up form. Instructions are optional:
    // without them the user is sent to the Telegram chat above.
    methods: [
      { id: 'transfer', title: 'Перевод', instructions: String(process.env.TOPUP_TRANSFER_INSTRUCTIONS || process.env.TOPUP_INSTRUCTIONS || '').replace(/\\n/g, '\n').trim() },
      { id: 'crypto', title: 'Крипта', instructions: String(process.env.TOPUP_CRYPTO_INSTRUCTIONS || '').replace(/\\n/g, '\n').trim() },
      { id: 'sbp', title: 'СБП', soon: true, instructions: '' },
    ],
  },

  staff: {
    // Владельцы: the only accounts that may grant or revoke «руководитель».
    ownerLogins: list(process.env.OWNER_LOGINS, ['tether', 'aeternal']),
  },

  market: {
    // Price in nights to turn a plain username into an NFT username.
    mintPrice: int(process.env.NFT_MINT_PRICE, 100),
  },

  cors: {
    // Origins allowed to call the API. A stolen token is only useful from a
    // page the browser will hand the response to, so this list is what stops a
    // cloned front-end on another domain from driving the real API.
    origins: list(process.env.CORS_ORIGINS, [
      'https://xnight.online',
      'https://www.xnight.online',
    ]),
    // Escape hatch for local development, where the origin is a random port.
    allowAll: bool(process.env.CORS_ALLOW_ALL, false),
  },

  uploads: {
    // app.html posts base64 images inside JSON bodies, hence the large limit.
    bodyLimit: process.env.BODY_LIMIT || '25mb',
  },

  log: {
    level: process.env.LOG_LEVEL || 'info',
    requests: bool(process.env.LOG_REQUESTS, true),
  },
};

module.exports = config;
