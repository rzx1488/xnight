'use strict';

/**
 * Premium.
 *
 *   GET  /api/premium                 plans, prices and the caller's status
 *   POST /api/premium/buy             buy a plan {plan}
 *   POST /api/premium/cosmetics       save Premium-only profile cosmetics
 *   /api/admin/premium/*              plans and prices, grant, revoke
 */

const express = require('express');

const helpers = require('../lib/helpers');
const premium = require('../lib/premium');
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
      if (e instanceof premium.PremiumError) return res.status(e.status).json({ error: e.message, code: 'premium_error' });
      return res.status(500).json({ error: 'Внутренняя ошибка', code: 'internal' });
    }
  };
}

function touch(...logins) {
  ws.invalidate('users', { logins: logins.map(helpers.normHandle), action: 'premium' });
}

router.get('/premium', handle(async (req) => ({ store: premium.storeView(req.user) })));

router.post('/premium/buy', requireAuth, rateLimit.limit('premium_buy', { windowMs: 60 * 1000, max: 10 }),
  handle(async (req) => {
    const out = premium.buy(req.user, req.body && req.body.plan);
    helpers.addAuditLog(req.user.login, 'premium_buy', out.plan.id, `price=${out.price} until=${out.status.until}`);
    touch(req.user.login);
    return { purchase: out, user: helpers.sanitizeSelf(req.user), store: premium.storeView(req.user) };
  }));

router.post('/premium/cosmetics', requireAuth, rateLimit.write(), handle(async (req) => {
  const cosmetics = premium.setCosmetics(req.user, req.body && req.body.premiumCosmetics);
  touch(req.user.login);
  return { premiumCosmetics: cosmetics, user: helpers.sanitizeSelf(req.user) };
}));

const admin = express.Router();
admin.use(requireAdmin);
admin.use(reloadOnChange(['/settings'], 'premium'));

admin.get('/', handle(async () => premium.adminList()));

admin.post('/settings', handle(async (req) => {
  const settings = premium.updateSettings(req.body || {});
  helpers.addAuditLog(req.user.login, 'premium_settings', '', JSON.stringify(settings).slice(0, 500));
  return { settings, ...premium.adminList() };
}));

admin.post('/grant', handle(async (req) => {
  const body = req.body || {};
  const user = premium.grant(req.user, body.login, { days: body.days, forever: Boolean(body.forever) });
  helpers.addAuditLog(req.user.login, 'premium_grant', user.login, body.forever ? 'forever' : `days=${body.days}`);
  touch(user.login);
  return premium.adminList();
}));

admin.post('/revoke', handle(async (req) => {
  const user = premium.revoke(req.user, (req.body || {}).login);
  helpers.addAuditLog(req.user.login, 'premium_revoke', user.login, '');
  touch(user.login);
  return premium.adminList();
}));

router.use('/admin/premium', admin);

module.exports = router;
