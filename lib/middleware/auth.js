'use strict';

/**
 * Authentication / authorisation middleware.
 *
 * `attachUser` runs on every request and resolves the session token into
 * `req.user`. `requireAuth` and `requireAdmin` then gate the routes that need
 * an identity, replacing the old scheme where the client simply asserted its
 * own login (and its own admin status) in the request body.
 */

const config = require('../config');
const sessions = require('../sessions');
const helpers = require('../helpers');
const log = require('../log');

function extractToken(req) {
  const header = req.get(config.auth.headerName);
  if (header) return String(header).trim();

  const auth = req.get('authorization');
  if (auth && /^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim();

  // navigator.sendBeacon cannot set headers, so a body field is accepted for
  // the unload path only (see routes/social.js `/heartbeat_offline`).
  if (req.body && typeof req.body.sessionToken === 'string') return req.body.sessionToken.trim();

  return null;
}

function attachUser(req, res, next) {
  req.sessionToken = extractToken(req);
  req.user = null;
  req.session = null;

  if (req.sessionToken) {
    const resolved = sessions.resolve(req.sessionToken);
    if (resolved) {
      req.user = resolved.user;
      req.session = resolved.session;
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (req.user) {
    if (req.user.isBanned) {
      return res.status(403).json({ error: 'Аккаунт заблокирован', code: 'banned' });
    }
    return next();
  }

  if (!config.auth.require) {
    // Migration mode: fall back to the body-supplied login so old browser tabs
    // keep working. Never enable in production.
    const claimed = req.body && (req.body.login || req.body.currentLogin || req.body.userLogin);
    const user = claimed ? helpers.findUserByLogin(claimed) : null;
    if (user) {
      req.user = user;
      req.legacyAuth = true;
      log.warn(`auth: legacy body-login accepted for ${helpers.normHandle(user.login)} `
        + `on ${req.method} ${req.path}`);
      return next();
    }
  }

  // `expired` distinguishes a stale token from no token at all, so the client
  // knows whether to sign the user out or simply stay on the login screen.
  return res.status(401).json({
    error: 'Требуется вход в аккаунт',
    code: 'unauthorized',
    expired: Boolean(req.sessionToken),
  });
}

function requireAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (!req.user.isAdmin) {
      log.warn(`auth: admin denied for ${helpers.normHandle(req.user.login)} on ${req.path}`);
      return res.status(403).json({ error: 'Доступ запрещён', code: 'forbidden' });
    }
    return next();
  });
}

/**
 * Allows the request when the caller owns the targeted account, or is an admin.
 * `pick` extracts the target handle from the request.
 */
function requireSelfOrAdmin(pick) {
  return (req, res, next) => requireAuth(req, res, () => {
    const target = helpers.normHandle(pick(req));
    const me = helpers.normHandle(req.user.login);

    if (!target || target === me || req.user.isAdmin) return next();

    // A previous handle of the same account still counts as self.
    const prev = Array.isArray(req.user.previousLogins) ? req.user.previousLogins : [];
    if (prev.some((p) => helpers.normHandle(p) === target)) return next();

    log.warn(`auth: ${me} tried to act as ${target} on ${req.path}`);
    return res.status(403).json({ error: 'Недостаточно прав', code: 'forbidden' });
  });
}

/** Optional identity: never rejects, only populates `req.user`. */
function optionalAuth(req, res, next) {
  next();
}

module.exports = {
  attachUser,
  requireAuth,
  requireAdmin,
  requireSelfOrAdmin,
  optionalAuth,
  extractToken,
};
