'use strict';

/**
 * Anonymous numbers (+888).
 *
 *   GET  /api/numbers/store        store state for the buy card
 *   POST /api/numbers/buy          buy a random +888 number
 *   GET  /api/numbers/info/:n      public card of a number (owner, price, where)
 *   /api/numbers/admin/*           settings, grant any number, edit, revoke
 */

const express = require('express');

const helpers = require('../lib/helpers');
const numbers = require('../lib/anonNumbers');
const ws = require('../lib/websocket');
const rateLimit = require('../lib/middleware/rateLimit');
const { requireAuth, requireAdmin } = require('../lib/middleware/auth');
const reloadOnChange = require('../lib/middleware/reloadOnChange');

const router = express.Router();

function handle(fn) {
  return async (req, res) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json({ success: true, ...out });
    } catch (e) {
      if (e instanceof numbers.NumberError) return res.status(e.status).json({ error: e.message, code: 'numbers_error' });
      return res.status(500).json({ error: 'Внутренняя ошибка', code: 'internal' });
    }
  };
}

function touch(...logins) {
  ws.invalidate('users', { logins: logins.map(helpers.normHandle), action: 'anon_numbers' });
}

router.get('/numbers/store', handle(async (req) => ({ store: numbers.storeView(req.user) })));

router.post('/numbers/buy', requireAuth, rateLimit.limit('numbers_buy', { windowMs: 60 * 1000, max: 20 }),
  handle(async (req) => {
    const entry = numbers.buy(req.user);
    helpers.addAuditLog(req.user.login, 'anon_number_buy', entry.display, `price=${entry.price} pretty=${entry.pretty}`);
    touch(req.user.login);
    return { number: entry, user: helpers.sanitizeSelf(req.user), store: numbers.storeView(req.user) };
  }));

router.get('/numbers/info/:n', handle(async (req) => ({ number: numbers.info(req.params.n) })));

const admin = express.Router();
admin.use(requireAdmin);
admin.use(reloadOnChange(['/settings'], 'numbers'));

admin.get('/', handle(async () => numbers.adminList()));

admin.get('/suggest', handle(async (req) => ({ suggestion: numbers.suggest(req.query.pretty === '1') })));

admin.get('/check', handle(async (req) => ({ check: numbers.check(req.query.number) })));

admin.post('/settings', handle(async (req) => {
  const settings = numbers.updateSettings(req.body || {});
  helpers.addAuditLog(req.user.login, 'anon_numbers_settings', 'store', settings);
  return { settings };
}));

admin.post('/grant', handle(async (req) => {
  const { user, entry } = numbers.grant(req.user.login, req.body || {});
  helpers.addAuditLog(req.user.login, 'anon_number_grant', helpers.normHandle(user.login), entry.display);
  touch(user.login);
  return { number: entry };
}));

admin.post('/edit', handle(async (req) => {
  const { user, entry } = numbers.edit(req.user.login, req.body.number, req.body.patch || {});
  helpers.addAuditLog(req.user.login, 'anon_number_edit', helpers.normHandle(user.login), entry.display);
  touch(user.login);
  return { number: entry };
}));

admin.post('/revoke', handle(async (req) => {
  const { user, entry } = numbers.revoke(req.user.login, req.body.number);
  helpers.addAuditLog(req.user.login, 'anon_number_revoke', helpers.normHandle(user.login), entry.display);
  touch(user.login);
  return { revoked: entry.display };
}));

router.use('/numbers/admin', admin);

module.exports = router;
