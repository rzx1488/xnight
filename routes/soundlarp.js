'use strict';

/**
 * xnight ⇄ Soundlarp account link. Protocol: SOUNDLARP_CONNECT_RU.md.
 *
 * Browser (xnight session):
 *   GET  /api/connect/soundlarp/describe?redirect_uri&state   consent screen data
 *   POST /api/connect/soundlarp/authorize {redirect_uri,state} → { redirect }
 *   POST /api/connect/soundlarp/deny      {redirect_uri,state} → { redirect }
 *   GET  /api/connect/soundlarp/status                         link state for the UI
 *   POST /api/connect/soundlarp/unlink                         unlink from xnight
 *
 * Soundlarp server:
 *   POST /api/connect/soundlarp/token   {code, client_secret, redirect_uri}
 *   GET  /api/connect/soundlarp/me      Authorization: Bearer <token>
 *   POST /api/connect/soundlarp/profile Authorization: Bearer <token>
 *   POST /api/connect/soundlarp/revoke  Authorization: Bearer <token>
 */

const express = require('express');

const helpers = require('../lib/helpers');
const link = require('../lib/soundlarpLink');
const ws = require('../lib/websocket');
const log = require('../lib/log');
const rateLimit = require('../lib/middleware/rateLimit');
const { requireAuth } = require('../lib/middleware/auth');

const router = express.Router();

function handle(fn) {
  return (req, res) => {
    try {
      const out = fn(req, res);
      if (!res.headersSent) res.json({ success: true, ...out });
    } catch (e) {
      if (e instanceof link.LinkError) return res.status(e.status).json({ error: e.message, code: e.code });
      log.error(`soundlarp link: ${e.stack || e}`);
      return res.status(500).json({ error: 'Внутренняя ошибка', code: 'internal' });
    }
  };
}

// Server-to-server calls carry no cookies or xnight session, only the link
// token; they must not be cached anywhere.
function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

const touch = (user) => ws.invalidate('users', { logins: [helpers.normHandle(user.login)], action: 'soundlarp' });

router.use('/connect/soundlarp', noStore);

// --- browser --------------------------------------------------------------------
router.get('/connect/soundlarp/describe', requireAuth, handle((req) => link.describe(req.user, req.query)));

router.post('/connect/soundlarp/authorize', requireAuth, rateLimit.write(), handle((req) => {
  const out = link.authorize(req.user, req.body || {});
  helpers.addAuditLog(req.user.login, 'soundlarp_authorize', helpers.normHandle(req.user.login), new URL(out.redirect).origin);
  return out;
}));

router.post('/connect/soundlarp/deny', requireAuth, handle((req) => link.deny(req.body || {})));

router.get('/connect/soundlarp/status', requireAuth, handle((req) => ({ link: link.status(req.user) })));

router.post('/connect/soundlarp/unlink', requireAuth, rateLimit.write(), handle((req) => {
  link.unlinkUser(req.user);
  helpers.addAuditLog(req.user.login, 'soundlarp_unlink', helpers.normHandle(req.user.login), 'from xnight');
  touch(req.user);
  return { link: link.status(req.user), user: helpers.sanitizeSelf(req.user) };
}));

// --- Soundlarp server --------------------------------------------------------------
router.post('/connect/soundlarp/token', rateLimit.limit('soundlarp_token', { windowMs: 60 * 1000, max: 60 }), handle((req) => {
  const out = link.exchange(req.body || {});
  const user = helpers.findUserByLogin(out.user.login);
  if (user) touch(user);
  log.info(`soundlarp: linked @${out.user.login}`);
  return out;
}));

router.get('/connect/soundlarp/me', handle((req) => ({ user: link.publicProfile(link.bearer(req).user) })));

router.post('/connect/soundlarp/profile', rateLimit.write(), handle((req) => {
  const { user } = link.bearer(req);
  const profile = link.setProfile(user, req.body || {});
  touch(user);
  return { soundlarp: profile };
}));

router.post('/connect/soundlarp/revoke', handle((req) => {
  const { user } = link.bearer(req);
  link.unlinkUser(user);
  helpers.addAuditLog(helpers.normHandle(user.login), 'soundlarp_unlink', helpers.normHandle(user.login), 'from Soundlarp');
  touch(user);
  return {};
}));

module.exports = router;
