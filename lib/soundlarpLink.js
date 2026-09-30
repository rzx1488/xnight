'use strict';

/**
 * Linking xnight and Soundlarp accounts — «Войти через xnight» (OAuth 2.0
 * authorization-code flow, xnight is the provider). Protocol for the Soundlarp
 * side: SOUNDLARP_CONNECT_RU.md.
 *
 *   1. Soundlarp sends the user to  /connect/soundlarp?redirect_uri=…&state=…
 *   2. The user (signed in to xnight) presses «Разрешить»; xnight redirects to
 *      redirect_uri?code=…&state=…  (code: single use, 5 minutes)
 *   3. The Soundlarp server swaps the code for a link token with its secret:
 *      POST /api/connect/soundlarp/token
 *   4. With `Authorization: Bearer <link token>` Soundlarp reads the xnight
 *      profile (/me) and tells xnight which Soundlarp profile it is (/profile).
 *
 * Link tokens are stored only as SHA-256 hashes (doc.soundlarpLinks). The
 * public part of the link — the Soundlarp username and profile URL — is on the
 * account as `user.soundlarp`, shown on the xnight profile.
 */

const crypto = require('crypto');

const config = require('./config');
const db = require('./db');
const helpers = require('./helpers');
const safe = require('./safe');

const CODE_TTL_MS = 5 * 60 * 1000;
const codes = new Map(); // code -> { userId, redirectUri, createdAt }

class LinkError extends Error {
  constructor(message, status = 400, code = 'invalid_request') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

function enabled() {
  return Boolean(config.soundlarp.clientSecret);
}

function store() {
  const doc = db.get();
  if (!doc.soundlarpLinks || typeof doc.soundlarpLinks !== 'object') doc.soundlarpLinks = {};
  return doc.soundlarpLinks; // tokenHash -> { userId, createdAt, lastUsedAt }
}

/** redirect_uri must be https on a Soundlarp origin (http://localhost for development). */
function checkRedirect(raw) {
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch (e) {
    throw new LinkError('Неверный redirect_uri');
  }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new LinkError('redirect_uri должен быть https');
  if (!local && !config.soundlarp.redirectOrigins.includes(u.origin)) {
    throw new LinkError(`redirect_uri не на домене Soundlarp (${u.origin})`);
  }
  u.hash = '';
  return u.href;
}

function checkState(raw) {
  const s = String(raw || '');
  if (!/^[A-Za-z0-9._~-]{8,200}$/.test(s)) throw new LinkError('state обязателен: 8–200 символов [A-Za-z0-9._~-]');
  return s;
}

function userById(id) {
  return (db.get().users || []).find((u) => String(u.id) === String(id)) || null;
}

/** What Soundlarp learns about the xnight account. */
function publicProfile(user) {
  const premium = require('./premium');
  return {
    id: String(user.id),
    login: helpers.normHandle(user.login),
    name: user.name || user.login,
    avatar: user.avatarImg ? (String(user.avatarImg).startsWith('/') ? config.publicUrl + user.avatarImg : user.avatarImg) : null,
    handleColor: user.handleColor || null,
    premium: premium.isActive(user),
    profileUrl: `${config.publicUrl}/@${helpers.normHandle(user.login)}`,
  };
}

// ---------------------------------------------------------------------------
// Steps 1–2: consent in xnight
// ---------------------------------------------------------------------------

function describe(user, query) {
  if (!enabled()) throw new LinkError('Привязка Soundlarp пока не настроена на сервере', 503, 'disabled');
  const redirectUri = checkRedirect(query.redirect_uri);
  checkState(query.state);
  if (query.client_id && String(query.client_id) !== config.soundlarp.clientId) throw new LinkError('Неизвестный client_id');
  return {
    client: { id: config.soundlarp.clientId, name: 'Soundlarp', site: new URL(redirectUri).origin },
    scopes: ['Ваш @логин и имя', 'Аватар и цвет ника', 'Статус XNight Premium'],
    user: publicProfile(user),
    linked: Boolean(user.soundlarp && user.soundlarp.linkedAt),
  };
}

function authorize(user, body) {
  if (!enabled()) throw new LinkError('Привязка Soundlarp пока не настроена на сервере', 503, 'disabled');
  const redirectUri = checkRedirect(body.redirect_uri);
  const state = checkState(body.state);
  const now = Date.now();
  for (const [k, v] of codes) if (now - v.createdAt > CODE_TTL_MS) codes.delete(k);
  const code = crypto.randomBytes(24).toString('base64url');
  codes.set(code, { userId: String(user.id), redirectUri, createdAt: now });
  const url = new URL(redirectUri);
  url.searchParams.set('code', code);
  url.searchParams.set('state', state);
  return { redirect: url.href };
}

function deny(body) {
  const redirectUri = checkRedirect(body.redirect_uri);
  const url = new URL(redirectUri);
  url.searchParams.set('error', 'access_denied');
  if (body.state) url.searchParams.set('state', checkState(body.state));
  return { redirect: url.href };
}

// ---------------------------------------------------------------------------
// Step 3: server-to-server exchange
// ---------------------------------------------------------------------------

function checkClient(body) {
  if (!enabled()) throw new LinkError('Привязка отключена', 503, 'disabled');
  const secret = String(body.client_secret || '');
  const a = Buffer.from(sha(secret));
  const b = Buffer.from(sha(config.soundlarp.clientSecret));
  if (!crypto.timingSafeEqual(a, b)) throw new LinkError('Неверный client_secret', 401, 'invalid_client');
  if (body.client_id && String(body.client_id) !== config.soundlarp.clientId) throw new LinkError('Неизвестный client_id', 401, 'invalid_client');
}

function exchange(body) {
  checkClient(body);
  const code = String(body.code || '');
  const item = codes.get(code);
  codes.delete(code); // single use, even when the rest fails
  if (!item || Date.now() - item.createdAt > CODE_TTL_MS) throw new LinkError('Код недействителен или истёк', 400, 'invalid_grant');
  if (body.redirect_uri && checkRedirect(body.redirect_uri) !== item.redirectUri) {
    throw new LinkError('redirect_uri не совпадает', 400, 'invalid_grant');
  }
  const user = userById(item.userId);
  if (!user || user.isBanned) throw new LinkError('Аккаунт недоступен', 400, 'invalid_grant');

  // One link per account: a new one replaces the old token.
  const links = store();
  for (const [h, v] of Object.entries(links)) if (String(v.userId) === String(user.id)) delete links[h];
  const token = `xl_${crypto.randomBytes(32).toString('base64url')}`;
  links[sha(token)] = { userId: String(user.id), createdAt: new Date().toISOString(), lastUsedAt: null };
  user.soundlarp = { ...(user.soundlarp || {}), linkedAt: new Date().toISOString() };
  db.save();
  return { access_token: token, token_type: 'Bearer', user: publicProfile(user) };
}

// ---------------------------------------------------------------------------
// Step 4: calls with the link token
// ---------------------------------------------------------------------------

function bearer(req) {
  const h = String(req.get('authorization') || '');
  const m = h.match(/^Bearer\s+(xl_[A-Za-z0-9_-]{20,})$/i);
  if (!m) throw new LinkError('Нужен заголовок Authorization: Bearer <token>', 401, 'invalid_token');
  const links = store();
  const rec = links[sha(m[1])];
  const user = rec ? userById(rec.userId) : null;
  if (!rec || !user) throw new LinkError('Связка отозвана', 401, 'invalid_token');
  if (user.isBanned) throw new LinkError('Аккаунт заблокирован', 403, 'banned');
  rec.lastUsedAt = new Date().toISOString();
  return { user, hash: sha(m[1]) };
}

/** Soundlarp tells xnight which Soundlarp profile the account is linked to. */
function setProfile(user, body) {
  const url = String(body.url || '').trim();
  let parsed = null;
  try {
    parsed = new URL(url);
  } catch (e) { /* checked below */ }
  if (!parsed || parsed.protocol !== 'https:' || !config.soundlarp.profileOrigins.includes(parsed.origin)) {
    throw new LinkError('url должен быть страницей на Soundlarp');
  }
  user.soundlarp = {
    ...(user.soundlarp || {}),
    id: safe.text(body.id, 80) || null,
    username: safe.text(body.username, 40).replace(/^@+/, '').trim() || null,
    name: safe.text(body.name, 60).trim() || null,
    url: parsed.href,
    avatar: safe.mediaOrNull(body.avatar, { externalize: false }),
    artist: Boolean(body.artist),
    updatedAt: new Date().toISOString(),
  };
  db.save();
  return user.soundlarp;
}

function unlinkUser(user) {
  const links = store();
  for (const [h, v] of Object.entries(links)) if (String(v.userId) === String(user.id)) delete links[h];
  delete user.soundlarp;
  db.save();
}

function status(user) {
  const s = user.soundlarp || null;
  return {
    enabled: enabled(),
    connectUrl: config.soundlarp.connectUrl,
    // Origins whose frame may ask the Soundlarp tab to sign in (postMessage).
    origins: config.soundlarp.redirectOrigins,
    linked: Boolean(s && s.linkedAt),
    profile: s,
  };
}

module.exports = {
  LinkError,
  enabled,
  describe,
  authorize,
  deny,
  exchange,
  bearer,
  publicProfile,
  setProfile,
  unlinkUser,
  status,
};
