'use strict';

/**
 * Casino API.
 *
 *   /api/casino/*        players: games, inventory, shop, promo codes, withdrawals
 *   /api/casino/admin/*  administrators: balances, prizes, promo codes, requests
 *
 * Identity always comes from the session token (requireAuth / requireAdmin).
 */

const express = require('express');

const db = require('../lib/db');
const helpers = require('../lib/helpers');
const roles = require('../lib/roles');
const casino = require('../lib/casino');
const crash = require('../lib/casinoCrash');
const giftsApi = require('../lib/giftsApi');
const valuation = require('../lib/casinoValue');
const ws = require('../lib/websocket');
const log = require('../lib/log');
const rateLimit = require('../lib/middleware/rateLimit');
const { requireAuth, requireAdmin } = require('../lib/middleware/auth');
const reloadOnChange = require('../lib/middleware/reloadOnChange');

const router = express.Router();

// v2.4 isolated casino inventory: perform the one-time bank/supply migration
// during server boot, so old bank gifts return to shop circulation immediately.
try {
  casino.migrateDetachedCasinoInventory();
} catch (e) {
  log.error(`casino: detached inventory migration failed: ${e.stack || e}`);
}

// Main site to mirror prices, supply and gift numbers from. Leave unset on the
// main site itself.
const SYNC_URL = String(process.env.CATALOG_SYNC_URL || '').trim();

// Bets and other state changes. Generous enough for fast manual play, tight
// enough that a script cannot hammer the RNG.
const playLimit = () => rateLimit.limit('casino', { windowMs: 60 * 1000, max: 600 });

function withUserLock(req, fn) {
  return casino.withUserLock(req.user ? casino.userKey(req.user) : 'anon', fn);
}

/** Wraps a handler so CasinoError becomes a JSON 4xx and anything else a 500. */
function handle(fn, { lock = false } = {}) {
  return async (req, res) => {
    try {
      const out = lock ? await withUserLock(req, () => fn(req, res)) : await fn(req, res);
      if (!res.headersSent) res.json({ success: true, ...out });
    } catch (e) {
      if (e instanceof casino.CasinoError) {
        return res.status(e.status).json({ error: e.message, code: 'casino_error' });
      }
      log.error(`casino: ${req.method} ${req.path} failed: ${e && e.stack ? e.stack : e}`);
      return res.status(500).json({ error: 'Внутренняя ошибка казино', code: 'internal' });
    }
  };
}

function me(user) {
  return {
    id: user.id,
    login: user.login,
    name: user.name || user.login,
    avatar: user.avatarImg || null,
    points: helpers.toInt(user.points, 0),
    isAdmin: Boolean(user.isAdmin),
    role: user.role || null,
  };
}

/** The balance lives on the user record, so the messenger must refresh too. */
function touchUsers(...logins) {
  ws.invalidate('users', { logins: logins.map(helpers.normHandle), action: 'casino' });
}

function inventoryView(user) {
  return casino.inventoryOf(user).slice().reverse();
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

// Maintenance: every player route answers 503 for everyone but xnight admins.
// The admin API (/casino/admin) and the catalogue export stay open.
router.use('/casino', (req, res, next) => {
  const path = req.path || '';
  if (path.startsWith('/admin') || path === '/catalog') return next();
  const s = casino.state().settings;
  if (!s.maintenance || (req.user && req.user.isAdmin)) return next();
  return res.status(503).json({
    error: s.maintenanceMessage,
    code: 'maintenance',
    maintenance: { message: s.maintenanceMessage, since: s.maintenanceSince || null },
  });
});

router.get('/casino/me', requireAuth, handle(async (req) => {
  casino.migrateDetachedCasinoInventory();
  await casino.settleStale(req.user);
  return {
    user: me(req.user),
    settings: casino.state().settings,
    maintenance: casino.state().settings.maintenance ? { message: casino.state().settings.maintenanceMessage } : null,
    prizes: casino.listPrizes(),
    inventory: inventoryView(req.user),
    history: casino.historyOf(req.user),
    withdrawals: casino.withdrawalsOf(req.user),
    cases: casino.listCases(),
    game: casino.currentGameView(req.user),
    plinko: casino.plinkoTables(),
    slots: casino.slotsView(req.user),
  };
}));

router.post('/casino/dice', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.playDice(req.user, req.body);
  touchUsers(req.user.login);
  return { result, user: me(req.user) };
}, { lock: true }));

router.post('/casino/plinko', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.playPlinko(req.user, req.body);
  touchUsers(req.user.login);
  return { result, user: me(req.user) };
}, { lock: true }));

// Slot: bet in nights, wins go to the slot bank, collected as gifts.
router.post('/casino/slots/spin', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.playSlots(req.user, req.body);
  touchUsers(req.user.login);
  return { result, user: me(req.user) };
}, { lock: true }));

router.post('/casino/slots/collect', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.collectSlots(req.user);
  helpers.addAuditLog(req.user.login, 'casino_slots_collect', `${result.gifts.length} gifts`, `${result.value} nights`);
  return { result, user: me(req.user), inventory: inventoryView(req.user) };
}, { lock: true }));

router.post('/casino/mines/start', requireAuth, playLimit(), handle(async (req) => {
  const game = casino.startMines(req.user, req.body);
  touchUsers(req.user.login);
  return { game, user: me(req.user) };
}, { lock: true }));

router.post('/casino/mines/reveal', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.revealMine(req.user, req.body);
  return { result, user: me(req.user) };
}, { lock: true }));

router.post('/casino/mines/cashout', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.cashoutMines(req.user);
  touchUsers(req.user.login);
  return { result, user: me(req.user) };
}, { lock: true }));

// Shared Crash: one round for everybody.
router.get('/casino/crash', requireAuth, handle(async (req) => ({ round: crash.view(req.user) })));

router.post('/casino/crash/bet', requireAuth, playLimit(), handle(async (req) => ({
  round: crash.placeBet(req.user, req.body),
}), { lock: true }));

router.post('/casino/crash/cancel', requireAuth, playLimit(), handle(async (req) => ({
  round: crash.cancelBet(req.user),
}), { lock: true }));

router.post('/casino/crash/cashout', requireAuth, playLimit(), handle(async (req) => ({
  round: await crash.cashout(req.user),
}), { lock: true }));

// Wins strip and records.
router.get('/casino/live', requireAuth, handle(async () => casino.liveView()));

router.post('/casino/upgrade', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.playUpgrade(req.user, req.body);
  return { result, user: me(req.user), inventory: inventoryView(req.user) };
}, { lock: true }));

router.post('/casino/cases/open', requireAuth, playLimit(), handle(async (req) => {
  const result = await casino.openCase(req.user, { caseId: req.body.caseId, count: req.body.count });
  touchUsers(req.user.login);
  return { result, user: me(req.user), inventory: inventoryView(req.user) };
}, { lock: true }));

router.post('/casino/promo', requireAuth, rateLimit.limit('casino_promo', { windowMs: 60 * 1000, max: 15 }),
  handle(async (req) => {
    const reward = await casino.redeemPromo(req.user, req.body.code);
    helpers.addAuditLog(req.user.login, 'casino_promo_redeem', String(req.body.code || '').toUpperCase(),
      `gifts=${reward.gifts.map((g) => g.name).join(', ') || '-'}`);
    touchUsers(req.user.login);
    return { reward, user: me(req.user), inventory: inventoryView(req.user) };
  }, { lock: true }));

// The player's xnight gifts, valued for the casino.
router.get('/casino/profile_gifts', requireAuth, handle(async (req) => ({
  gifts: await casino.profileGifts(req.user),
})));

router.post('/casino/deposit', requireAuth, playLimit(), handle(async (req) => {
  const ids = req.body.giftIds || req.body.giftId;
  const deposited = await casino.depositGifts(req.user, ids);
  helpers.addAuditLog(req.user.login, 'casino_deposit', `${deposited.length} gifts`,
    deposited.map((g) => `${g.upgrade ? g.upgrade.title : g.name}=${g.price}`).join(', '));
  touchUsers(req.user.login);
  return { deposited, inventory: inventoryView(req.user) };
}, { lock: true }));

// Sell casino gifts for nights: the xnight balance, so the messenger updates too.
router.post('/casino/sell', requireAuth, playLimit(), handle(async (req) => {
  const out = casino.sellGifts(req.user, req.body.uids || req.body.uid);
  helpers.addAuditLog(req.user.login, 'casino_sell', `${out.sold.length} gifts`, `+${out.total} nights`);
  touchUsers(req.user.login);
  return { ...out, user: me(req.user), inventory: inventoryView(req.user) };
}, { lock: true }));

// Shop, supply and collectible counters — read by other copies of the casino
// (e.g. local development) to keep prices and #numbers in step with this one.
router.get('/casino/catalog', (req, res) => res.json(casino.catalogExport()));

router.post('/casino/withdraw', requireAuth, playLimit(), handle(async (req) => {
  const request = casino.requestWithdrawal(req.user, req.body);
  log.info(`casino: withdrawal ${request.id} ${request.login} -> @${request.username} (${request.gift.name})`
    + (request.instant ? ' [instant]' : ''));
  if (request.instant) {
    const logins = [helpers.normHandle(request.login)];
    touchUsers(...logins);
    ws.invalidate('directMessages', { participants: logins, action: 'gift_received' }, { logins });
    ws.deliverDirectMessage(request.notice);
    delete request.notice;
    delete request.recipient;
    delete request.owner;
  }
  return { request, inventory: inventoryView(req.user), withdrawals: casino.withdrawalsOf(req.user) };
}, { lock: true }));

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------
const admin = express.Router();
admin.use(requireAdmin);
// Casino open/closed, prices, cases and prizes: reload every open page.
admin.use(reloadOnChange(['/settings', '/shop_items/update', '/shop_items/import', '/sync', '/prizes', '/prizes/import_all', '/prizes/toggle', '/prizes/delete', '/cases', '/cases/toggle', '/cases/delete', '/valuation', '/value_override', '/gift_price'], 'casino'));

admin.get('/overview', handle(async (req) => {
  const c = casino.state();
  return {
    isOwner: roles.rankOf(req.user) >= 4,
    settings: c.settings,
    totals: c.totals,
    pending: c.withdrawals.filter((w) => w.status === 'pending').length,
    prizes: c.prizes.length,
    promoCodes: c.promoCodes.filter((p) => p.active).length,
    sync: { url: SYNC_URL || null, last: c.lastSync || null },
    recent: c.ledger.slice(-50).reverse(),
  };
}));

admin.post('/settings', handle(async (req) => {
  const settings = casino.updateSettings(req.body);
  helpers.addAuditLog(req.user.login, 'casino_settings', 'casino', settings);
  return { settings };
}));

// Users -----------------------------------------------------------------------

admin.get('/users', handle(async (req) => {
  const q = helpers.normHandle(req.query.q || '');
  const users = db.get().users
    .filter((u) => !q || helpers.normHandle(u.login).includes(q)
      || String(u.name || '').toLowerCase().includes(q))
    .slice(0, 50)
    .map(casino.userSummary);
  return { users };
}));

admin.get('/users/:login', handle(async (req) => {
  const user = helpers.findUserByAnyHandle(req.params.login);
  if (!user) throw new casino.CasinoError('Пользователь не найден', 404);
  return {
    user: casino.userSummary(user),
    inventory: inventoryView(user),
    history: casino.historyOf(user, 100),
    withdrawals: casino.withdrawalsOf(user),
  };
}));

admin.post('/balance', handle(async (req) => {
  const user = helpers.findUserByAnyHandle(req.body.login);
  if (!user) throw new casino.CasinoError('Пользователь не найден', 404);
  const delta = helpers.toInt(req.body.delta, 0);
  const total = casino.adjustBalance(user, delta);
  const reason = String(req.body.reason || '').trim().slice(0, 200);
  helpers.addAuditLog(req.user.login, 'casino_balance', helpers.normHandle(user.login),
    `delta=${delta} total=${total}${reason ? ` reason=${reason}` : ''}`);
  touchUsers(user.login);
  return { user: casino.userSummary(user) };
}));

admin.post('/grant_gift', handle(async (req) => {
  const user = helpers.findUserByAnyHandle(req.body.login);
  if (!user) throw new casino.CasinoError('Пользователь не найден', 404);
  const gift = await casino.grantPrize(user, req.body.prizeId, req.user.login);
  helpers.addAuditLog(req.user.login, 'casino_grant_gift', helpers.normHandle(user.login), gift.name);
  return { gift, user: casino.userSummary(user) };
}));

// Prizes ----------------------------------------------------------------------

admin.get('/shop_items', handle(async () => ({ items: casino.shopCatalogue() })));

// Price, supply, name and visibility of one or many catalogue entries.
admin.post('/shop_items/update', handle(async (req) => {
  const ids = req.body.ids || req.body.id;
  const result = casino.updateShopItems(ids, req.body.patch || {});
  if (result.changes.length) {
    helpers.addAuditLog(req.user.login, 'shop_items_update', `${result.updated} items`,
      result.changes.slice(0, 50).join('; '));
  }
  return { ...result, items: casino.shopCatalogue() };
}));

admin.post('/shop_items/import', handle(async (req) => {
  const result = await casino.importAllGifts(req.body);
  helpers.addAuditLog(req.user.login, 'shop_items_import', 'api.changes.tg',
    `added=${result.added} price=${req.body.price} upgrade=${req.body.upgradePrice} hidden=${req.body.hidden !== false}`);
  return { ...result, items: casino.shopCatalogue() };
}));

admin.post('/sync', handle(async (req) => {
  const result = await casino.syncCatalog(SYNC_URL);
  helpers.addAuditLog(req.user.login, 'casino_sync', SYNC_URL,
    `added=${result.added} updated=${result.updated} counters=${result.counters}`);
  return { sync: result, prizes: casino.listPrizes({ includeDisabled: true }) };
}));

admin.get('/prizes', handle(async () => ({ prizes: casino.listPrizes({ includeDisabled: true }) })));

admin.post('/prizes', handle(async (req) => {
  const prize = await casino.upsertPrize(req.body, req.user.login);
  helpers.addAuditLog(req.user.login, 'casino_prize_save', prize.id,
    `${prize.giftKey} ${prize.type} price=${prize.price}`);
  return { prize, prizes: casino.listPrizes({ includeDisabled: true }) };
}));

// Every site-shop gift as a prize at once (plain + random upgrade, shop prices).
admin.post('/prizes/import_all', handle(async (req) => {
  const result = await casino.importAllPrizes(req.body || {}, req.user.login);
  helpers.addAuditLog(req.user.login, 'casino_prizes_import', `${result.added} prizes`,
    `skipped=${result.skipped} failed=${result.failed.length}`);
  return { ...result, prizes: casino.listPrizes({ includeDisabled: true }) };
}));

admin.post('/prizes/toggle', handle(async (req) => {
  casino.togglePrize(req.body.id, req.body.enabled);
  return { prizes: casino.listPrizes({ includeDisabled: true }) };
}));

admin.post('/prizes/delete', handle(async (req) => {
  casino.removePrize(req.body.id);
  helpers.addAuditLog(req.user.login, 'casino_prize_delete', String(req.body.id));
  return { prizes: casino.listPrizes({ includeDisabled: true }) };
}));

// Gift names and attribute tables from api.changes.tg, for the prize editor.
let giftNames = { at: 0, list: [] };
admin.get('/catalog', handle(async () => {
  if (Date.now() - giftNames.at > 6 * 3600 * 1000 || !giftNames.list.length) {
    const res = await fetch(`${giftsApi.BASE}/gifts`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new casino.CasinoError('api.changes.tg недоступен', 502);
    giftNames = { at: Date.now(), list: await res.json() };
  }
  return { gifts: giftNames.list };
}));

admin.get('/catalog/:gift', handle(async (req) => {
  const tables = await giftsApi.getAttributeTables(req.params.gift);
  if (!tables) throw new casino.CasinoError('Подарок не найден или не улучшаемый', 404);
  const pick = (list) => list.map((e) => ({ name: e.name, rarityPercent: e.rarityPercent,
    img: e.img || null, symbolUrl: e.symbolUrl || null }));
  return { models: pick(tables.models), patterns: pick(tables.patterns) };
}));

// Cases -----------------------------------------------------------------------

admin.get('/cases', handle(async () => ({ cases: casino.listCases({ admin: true }) })));

admin.post('/cases', handle(async (req) => {
  const cs = casino.upsertCase(req.body, req.user.login);
  helpers.addAuditLog(req.user.login, 'casino_case_save', cs.id, `${cs.name} price=${cs.price} items=${cs.items.length}`);
  return { case: cs, cases: casino.listCases({ admin: true }) };
}));

admin.post('/cases/toggle', handle(async (req) => {
  casino.toggleCase(req.body.id, req.body.enabled);
  return { cases: casino.listCases({ admin: true }) };
}));

admin.post('/cases/delete', handle(async (req) => {
  casino.removeCase(req.body.id);
  helpers.addAuditLog(req.user.login, 'casino_case_delete', String(req.body.id));
  return { cases: casino.listCases({ admin: true }) };
}));

// Promo codes -----------------------------------------------------------------

admin.get('/promo', handle(async () => ({ promoCodes: casino.state().promoCodes.slice().reverse() })));

admin.post('/promo', handle(async (req) => {
  const promo = casino.createPromo(req.body, req.user.login);
  helpers.addAuditLog(req.user.login, 'casino_promo_create', promo.code,
    `prize=${promo.prizeId || '-'} case=${promo.caseId || '-'} uses=${promo.maxUses}`);
  return { promo, promoCodes: casino.state().promoCodes.slice().reverse() };
}));

admin.post('/promo/toggle', handle(async (req) => {
  casino.setPromoActive(req.body.code, req.body.active);
  return { promoCodes: casino.state().promoCodes.slice().reverse() };
}));

admin.post('/promo/delete', handle(async (req) => {
  casino.deletePromo(req.body.code);
  helpers.addAuditLog(req.user.login, 'casino_promo_delete', String(req.body.code));
  return { promoCodes: casino.state().promoCodes.slice().reverse() };
}));

// Valuation --------------------------------------------------------------------

admin.get('/valuation', handle(async () => ({ valuation: valuation.settings(), defaults: valuation.DEFAULTS })));

admin.post('/valuation', handle(async (req) => {
  let v;
  try { v = valuation.updateSettings(req.body || {}); } catch (e) { throw new casino.CasinoError(e.message); }
  helpers.addAuditLog(req.user.login, 'casino_valuation', 'settings', v);
  return { valuation: v };
}));

// A player's xnight gifts and casino gifts, with how each value came about.
admin.get('/users/:login/gifts', handle(async (req) => {
  const user = helpers.findUserByAnyHandle(req.params.login);
  if (!user) throw new casino.CasinoError('Пользователь не найден', 404);
  return { user: casino.userSummary(user), profile: await casino.profileGiftsOf(user), inventory: inventoryView(user) };
}));

admin.post('/value_override', handle(async (req) => {
  const value = casino.setValueOverride(req.body.giftId, req.body.value);
  helpers.addAuditLog(req.user.login, 'casino_value_override', String(req.body.giftId), `value=${value}`);
  return { value };
}));

// The price of a gift that is already in someone's casino inventory is fixed:
// it is what was staked, won or deposited, and it is what a sale pays out.
admin.post('/gift_price', handle(async () => {
  throw new casino.CasinoError('Цену выданного подарка менять нельзя', 403);
}));

// Anti-dupe --------------------------------------------------------------------

admin.get('/dupes', handle(async () => ({ groups: casino.findDuplicates() })));

admin.post('/gifts/freeze', handle(async (req) => {
  const gift = casino.freezeGift(req.body.uid, req.body.frozen !== false, req.user.login);
  helpers.addAuditLog(req.user.login, req.body.frozen !== false ? 'casino_freeze' : 'casino_unfreeze', gift.uid);
  return { gift };
}));

admin.post('/gifts/remove', handle(async (req) => {
  if (req.body.uid) {
    const gift = casino.removeCasinoGift(req.body.uid, req.user.login);
    helpers.addAuditLog(req.user.login, 'casino_remove_gift', gift.uid, gift.upgrade ? gift.upgrade.title : gift.name);
    return { removed: 'casino' };
  }
  const { user, rec } = casino.removeProfileGift(req.body.login, req.body.giftId, req.user.login);
  helpers.addAuditLog(req.user.login, 'casino_remove_profile_gift', helpers.normHandle(user.login),
    `${rec.id} ${rec.upgrade ? rec.upgrade.title : rec.name}`);
  touchUsers(user.login);
  return { removed: 'profile' };
}));

admin.get('/bank', handle(async () => ({ bank: [], disabled: true })));

admin.get('/moves', handle(async (req) => ({ moves: casino.movesView({ q: req.query.q }) })));

// Owners only: wipe casino statistics (records, totals, feed). Balances kept.
admin.post('/reset_stats', handle(async (req) => {
  if (roles.rankOf(req.user) < 4) throw new casino.CasinoError('Только владельцы', 403);
  const out = casino.resetStats();
  helpers.addAuditLog(req.user.login, 'casino_reset_stats', '', '');
  return out;
}));

// Withdrawals -----------------------------------------------------------------

admin.get('/withdrawals', handle(async (req) => {
  const status = String(req.query.status || 'pending');
  const list = casino.state().withdrawals
    .filter((w) => status === 'all' || w.status === status)
    .slice()
    .reverse()
    .slice(0, 200);
  return { withdrawals: list };
}));

admin.post('/withdrawals/approve', handle(async (req) => {
  const { req: request, owner, recipient, notice } = casino.approveWithdrawal(req.body.id, req.user.login);
  const logins = [helpers.normHandle(owner.login), helpers.normHandle(recipient.login)];
  touchUsers(...logins);
  ws.invalidate('directMessages', { participants: logins, action: 'gift_received' }, { logins });
  ws.deliverDirectMessage(notice);
  helpers.addAuditLog(req.user.login, 'casino_withdraw_approve', request.id,
    `${request.login} -> @${request.username}: ${request.gift.title || request.gift.name}`);
  return { request };
}));

admin.post('/withdrawals/reject', handle(async (req) => {
  const request = casino.rejectWithdrawal(req.body.id, req.user.login, req.body.reason);
  helpers.addAuditLog(req.user.login, 'casino_withdraw_reject', request.id, request.reason || '');
  return { request };
}));

router.use('/casino/admin', admin);

// Keep a separate copy's catalogue in step with the main site automatically.
if (SYNC_URL) {
  const run = () => casino.syncCatalog(SYNC_URL)
    .then((r) => log.info(`casino: catalogue synced from ${SYNC_URL} `
      + `(+${r.added} new, ${r.updated} updated, counters ${r.counters == null ? 'n/a' : r.counters})`))
    .catch((e) => log.warn(`casino: catalogue sync from ${SYNC_URL} failed: ${e.message}`));
  setTimeout(run, 3000).unref();
  setInterval(run, 10 * 60 * 1000).unref();
}

module.exports = router;
