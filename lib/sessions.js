'use strict';

/**
 * Session tokens.
 *
 * A login hands the browser an opaque token; the server stores only its
 * SHA-256 digest in `db.sessions`. Every subsequent request identifies the
 * caller through the `x-session-token` header, so authority no longer comes
 * from a login string supplied by the client.
 *
 * A session is bound to the account's immutable `id`, never to its handle.
 * Binding by handle was exploitable: deleting a user and later creating a new
 * account with the same handle handed every one of the old account's live
 * tokens to the new one — including its privileges. Handles are reusable,
 * so they cannot carry identity.
 *
 * `user.sessionEpoch` is the second half of that guarantee. Bumping it
 * invalidates every token of the account without needing to find and delete
 * the session rows, so a credential change is effective even if the session
 * list is edited out of band (a maintenance script, a restored backup).
 */

const config = require('./config');
const cryptoUtil = require('./crypto');
const db = require('./db');
const log = require('./log');

const MAX_SESSIONS_PER_USER = 20;

function normaliseLogin(login) {
  return String(login || '').trim().toLowerCase().replace(/@/g, '');
}

/** Absent on legacy records; treated as zero so old rows stay comparable. */
function epochOf(user) {
  const n = Number(user && user.sessionEpoch);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Invalidates every token of an account by moving its epoch forward.
 * Call this on any credential change.
 */
function bumpEpoch(user) {
  if (!user) return 0;
  user.sessionEpoch = epochOf(user) + 1;
  return user.sessionEpoch;
}

function pruneExpired(doc) {
  const now = Date.now();
  const before = doc.sessions.length;
  doc.sessions = doc.sessions.filter((s) => s && s.expiresAt > now);
  return before - doc.sessions.length;
}

/**
 * Issues a token for a user.
 * Returns the plaintext token — it is never recoverable afterwards.
 */
function issue(user, meta = {}) {
  const doc = db.get();
  const login = normaliseLogin(user.login);
  if (!login) return null;

  // Without an id the session could not be bound to the account, and a
  // handle-bound session is precisely what this module refuses to create.
  if (user.id == null) {
    log.error(`sessions: refusing to issue a token for ${login} — record has no id`);
    return null;
  }

  pruneExpired(doc);

  const token = cryptoUtil.randomToken(32);
  const now = Date.now();

  doc.sessions.push({
    tokenHash: cryptoUtil.hashToken(token),
    userId: user.id,
    epoch: epochOf(user),
    // Kept for the session list and the audit trail only — never for lookup.
    login,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + config.auth.tokenTtlMs,
    ip: meta.ip || null,
    userAgent: meta.userAgent ? String(meta.userAgent).slice(0, 200) : null,
  });

  // Keep only the newest N sessions for this account.
  const mine = doc.sessions.filter((s) => sameUser(s, user));
  if (mine.length > MAX_SESSIONS_PER_USER) {
    mine.sort((a, b) => b.createdAt - a.createdAt);
    const keep = new Set(mine.slice(0, MAX_SESSIONS_PER_USER).map((s) => s.tokenHash));
    doc.sessions = doc.sessions.filter((s) => !sameUser(s, user) || keep.has(s.tokenHash));
  }

  db.save();
  return token;
}

/** Whether a session row belongs to the given account. */
function sameUser(session, user) {
  if (!session || !user || user.id == null || session.userId == null) return false;
  return String(session.userId) === String(user.id);
}

/** Resolves a plaintext token to `{ session, user }`, or null. */
function resolve(token) {
  if (!token) return null;

  const doc = db.get();
  const hash = cryptoUtil.hashToken(token);
  const session = doc.sessions.find((s) => s && s.tokenHash === hash);
  if (!session) return null;

  const drop = (reason) => {
    doc.sessions = doc.sessions.filter((s) => s.tokenHash !== hash);
    db.save();
    if (reason) log.debug(`sessions: dropped a token (${reason})`);
    return null;
  };

  if (session.expiresAt <= Date.now()) return drop('expired');

  // Pre-`userId` rows cannot be bound to an account, so they are not honoured.
  // Those sessions predate this module's guarantee; their owners sign in again.
  if (session.userId == null) return drop('legacy row without userId');

  const user = doc.users.find((u) => u.id != null && String(u.id) === String(session.userId));
  if (!user) return drop('account no longer exists');

  // A credential change moved the epoch on; every token minted before it is
  // dead regardless of whether its row was deleted.
  if (Number(session.epoch || 0) !== epochOf(user)) return drop('superseded epoch');

  // A rename keeps the session valid — the binding never used the handle. The
  // stored copy is refreshed so the session list reads correctly.
  const currentLogin = normaliseLogin(user.login);
  if (currentLogin && currentLogin !== session.login) {
    session.login = currentLogin;
  }

  // Throttle writes — only persist `lastSeenAt` once a minute.
  const now = Date.now();
  if (now - (session.lastSeenAt || 0) > 60 * 1000) {
    session.lastSeenAt = now;
    db.save();
  }

  return { session, user };
}

/** Revokes one token. */
function revoke(token) {
  if (!token) return false;
  const doc = db.get();
  const hash = cryptoUtil.hashToken(token);
  const before = doc.sessions.length;
  doc.sessions = doc.sessions.filter((s) => s.tokenHash !== hash);
  if (doc.sessions.length !== before) {
    db.save();
    return true;
  }
  return false;
}

/**
 * Revokes every session of an account and moves its epoch on, so a token that
 * survives in a stale copy of the session list is still refused.
 */
function revokeAllForUser(user) {
  if (!user) return 0;

  const doc = db.get();
  const before = doc.sessions.length;
  doc.sessions = doc.sessions.filter((s) => !sameUser(s, user));

  // Rows that predate the id binding are keyed only by handle; clear those too,
  // otherwise a revoke would silently leave them behind.
  const login = normaliseLogin(user.login);
  doc.sessions = doc.sessions.filter((s) => !(s.userId == null && s.login === login));

  bumpEpoch(user);
  db.save();
  return before - doc.sessions.length;
}

/** Revokes every session of an account by handle. */
function revokeAllForLogin(login) {
  const target = normaliseLogin(login);
  if (!target) return 0;

  const doc = db.get();
  const user = doc.users.find((u) => normaliseLogin(u.login) === target);
  if (user) return revokeAllForUser(user);

  // No such account: drop whatever rows still name the handle, so deleting a
  // user cannot leave tokens that a later namesake would inherit.
  const before = doc.sessions.length;
  doc.sessions = doc.sessions.filter((s) => s.login !== target);
  const removed = before - doc.sessions.length;
  if (removed) db.save();
  return removed;
}

/** Sessions of an account, newest first, without token digests. */
function listForUser(user, currentToken = null) {
  if (!user) return [];
  const doc = db.get();
  const currentHash = currentToken ? cryptoUtil.hashToken(currentToken) : null;

  return doc.sessions
    .filter((s) => sameUser(s, user))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
    .map((s) => ({
      id: s.tokenHash.slice(0, 12),
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: s.expiresAt,
      ip: s.ip,
      userAgent: s.userAgent,
      current: currentHash ? s.tokenHash === currentHash : false,
    }));
}

/** Revokes a session by the short id returned from `listForUser`. */
function revokeById(user, shortId) {
  if (!user) return 0;
  const id = String(shortId || '');
  if (!id) return 0;

  const doc = db.get();
  const before = doc.sessions.length;
  doc.sessions = doc.sessions.filter(
    (s) => !(sameUser(s, user) && s.tokenHash.startsWith(id)),
  );
  const removed = before - doc.sessions.length;
  if (removed) db.save();
  return removed;
}

/**
 * Drops expired rows, plus any row that can no longer be bound to an account:
 * pre-`userId` rows, orphans of deleted users and tokens behind their epoch.
 */
function sweep() {
  const doc = db.get();
  const removed = pruneExpired(doc);

  const byId = new Map();
  for (const u of doc.users) {
    if (u.id != null) byId.set(String(u.id), u);
  }

  const before = doc.sessions.length;
  doc.sessions = doc.sessions.filter((s) => {
    if (!s || s.userId == null) return false;
    const user = byId.get(String(s.userId));
    if (!user) return false;
    return Number(s.epoch || 0) === epochOf(user);
  });
  const unbound = before - doc.sessions.length;

  if (removed) log.info(`sessions: pruned ${removed} expired`);
  if (unbound) log.warn(`sessions: pruned ${unbound} unbindable (no id, orphaned or superseded)`);
  if (removed || unbound) db.save();

  return removed + unbound;
}

module.exports = {
  issue,
  resolve,
  revoke,
  revokeAllForUser,
  revokeAllForLogin,
  revokeById,
  listForUser,
  sweep,
  bumpEpoch,
  epochOf,
  sameUser,
  normaliseLogin,
};
