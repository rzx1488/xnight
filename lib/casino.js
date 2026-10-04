'use strict';

/**
 * Casino: gift prizes, game engines, inventory, promo codes and withdrawals.
 *
 * Games are gifts for gifts: a stake is one or more gifts from the casino
 * inventory, valued at their prices, and winnings are paid out only in gifts —
 * the casino never credits stars. Stars are only spent (the gift shop, cases,
 * the slot, whose wins wait in a slot bank until collected as gifts).
 * Every outcome is decided here with a CSPRNG — the client only animates a
 * settled result.
 *
 * A win is worth `stake × multiplier`. That value is filled with gifts, most
 * expensive first; the remainder too small for any gift becomes a chance to get
 * one more (remainder / its price), so a game's expected return does not depend
 * on which prizes the administrators have configured.
 *
 * Prizes are entries of the site's own gift shop (`doc.shop_items`), so they
 * share its prices, its limited-edition supply and its collectible numbering
 * (`doc.giftCounters`): a casino Plush Pepe continues the same #N sequence as
 * one upgraded in the messenger. Three kinds, all built from api.changes.tg:
 *
 *   plain   the original gift                  — worth the shop price
 *   random  upgraded, model/backdrop/pattern rolled by real rarities
 *                                              — shop price + upgrade price
 *   black   upgraded, model and pattern fixed by the administrator, Black backdrop
 *
 * Players can also deposit gifts from their profile into the casino and
 * withdraw them back (the same record, number and attributes).
 *
 * All casino state lives under `doc.casino`, which /api/db never returns.
 */

const crypto = require('crypto');

const db = require('./db');
const helpers = require('./helpers');
const gifts = require('./gifts');
const giftsApi = require('./giftsApi');
const log = require('./log');
const media = require('./media');
const ws = require('./websocket');
const valuation = require('./casinoValue');
const slots = require('./casinoSlots');
const roles = require('./roles');

// Share of every stake the games return on average (1% house edge).
const RTP = 0.99;

const PRIZE_TYPES = ['plain', 'random', 'black'];

// Telegram's Black backdrop (backdropId 0 in api.changes.tg /backdrops). Used
// when the gift's own table does not list it.
const BLACK_BACKDROP = {
  name: 'Black',
  centerColor: '#363738',
  edgeColor: '#0e0f0f',
  patternColor: '#6c6868',
  textColor: '#8c8f91',
};

// Return to player per game (share of the stake paid back on average). The
// shown multipliers and chances are computed from these, so what a player
// sees is always what the game pays.
const DEFAULT_RTP = { crash: 0.93, dice: 0.93, plinko: 0.92, mines: 0.92, upgrade: 0.9, slots: 0.93 };
const PLINKO_BASE_RTP = 0.99; // the tables below are drawn for this
// RTP of lib/casinoSlots.js with its own paytable (tools/sim-slots.js, 6M spins:
// normal 95.5 %, ante 96.4 %, bonus buy 94.2 %). Pays are scaled from this.
const SLOT_BASE_RTP = 0.955;

const DEFAULT_SETTINGS = {
  minMines: 7,
  sellEnabled: true,
  sellRate: 0.8, // share of the casino value paid in nights when a gift is sold
  minBet: 10,
  maxBet: 100000,
  enabled: true,
  depositsEnabled: true,
  instantSelfWithdraw: false,
  // Maintenance: the casino is closed to everyone except xnight administrators.
  maintenance: false,
  maintenanceMessage: 'Казино на техническом обслуживании. Скоро вернёмся!',
};

const LEDGER_LIMIT = 5000;

// Crash: m(t) = e^(k·t), t in milliseconds — ×2 after ~5.8 s, ×10 after ~19 s.
const CRASH_K = 0.00012;
const CRASH_MAX = 1000;

const PLINKO_ROWS = 12;
const PLINKO_TABLES = {
  low: [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
  med: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
  high: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
};

const MINES_CELLS = 25;

class CasinoError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** The casino section of the document, created on first use. */
function state() {
  const doc = db.get();
  if (!doc.casino || typeof doc.casino !== 'object') doc.casino = {};
  const c = doc.casino;
  for (const key of ['prizes', 'promoCodes', 'withdrawals', 'ledger', 'cases', 'pool', 'moves', 'feed']) {
    if (!Array.isArray(c[key])) c[key] = [];
  }
  for (const key of ['inventory', 'games', 'counters', 'valueOverrides', 'records', 'slotBank', 'virtualGiftCounters']) {
    if (!c[key] || typeof c[key] !== 'object') c[key] = {};
  }
  // Fill missing defaults in place: callers keep references to this object.
  if (!c.settings || typeof c.settings !== 'object') c.settings = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) if (c.settings[k] === undefined) c.settings[k] = v;
  if (!c.settings.rtp || typeof c.settings.rtp !== 'object') c.settings.rtp = {};
  for (const [k, v] of Object.entries(DEFAULT_RTP)) if (!(Number(c.settings.rtp[k]) > 0)) c.settings.rtp[k] = v;
  if (!c.totals || typeof c.totals !== 'object') {
    c.totals = { wagered: 0, returned: 0, bets: 0, byGame: {} };
  }
  return c;
}

/** RTP of a game, kept within 50–99 %. */
function rtpFor(game) {
  const v = Number(state().settings.rtp[game]);
  return Math.min(0.99, Math.max(0.5, Number.isFinite(v) ? v : DEFAULT_RTP[game] || 0.9));
}

/** Plinko tables scaled to the configured RTP. */
function plinkoTables() {
  const k = rtpFor('plinko') / PLINKO_BASE_RTP;
  const out = {};
  for (const [risk, row] of Object.entries(PLINKO_TABLES)) out[risk] = row.map((m) => floor2(m * k));
  return out;
}

/** Accounts are keyed by immutable id: handles are reusable. */
function userKey(user) {
  return String(user.id != null ? user.id : helpers.normHandle(user.login));
}

function inventoryOf(user) {
  const c = state();
  const key = userKey(user);
  if (!Array.isArray(c.inventory[key])) c.inventory[key] = [];
  return c.inventory[key];
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
}

/** Uniform float in [0, 1) from a CSPRNG. */
function rand() {
  return crypto.randomInt(0, 2 ** 48 - 1) / 2 ** 48;
}

const floor2 = (n) => Math.floor(n * 100) / 100;

// ---------------------------------------------------------------------------
// Gift movements
//
// Every time a gift enters, leaves or changes hands inside the casino it is
// written here: the audit trail the anti-dupe tools and the admin panel read.
// ---------------------------------------------------------------------------

const MOVES_LIMIT = 10000;

function giftRef(g) {
  const up = g && g.upgrade;
  return {
    uid: g && g.uid ? g.uid : null,
    giftId: g && g.original ? String(g.original.id) : (g && g.id ? String(g.id) : null),
    itemId: g ? g.itemId || null : null,
    number: up && up.number ? up.number : null,
    name: g ? (up ? up.title : g.name) : null,
    price: g ? helpers.toInt(g.price, 0) : 0,
  };
}

function logMove(action, gift, { from = null, to = null, by = null, note = null } = {}) {
  const c = state();
  c.moves.push({ at: Date.now(), action, ...giftRef(gift), from, to, by, note });
  if (c.moves.length > MOVES_LIMIT) c.moves.splice(0, c.moves.length - MOVES_LIMIT);
}

const who = (user) => (user ? `@${helpers.normHandle(user.login)}` : null);

// ---------------------------------------------------------------------------
// Balance
// ---------------------------------------------------------------------------

function balanceOf(user) {
  return helpers.toInt(user.points, 0);
}


const MAX_STAKE_GIFTS = 20;

/**
 * The gifts a request stakes (`giftUids`, or a single `giftUid`), validated
 * but not yet taken, so a game can check its own rules first.
 */
function pickStake(user, body) {
  const c = state();
  if (!c.settings.enabled) throw new CasinoError('Казино временно закрыто');
  const raw = body && Array.isArray(body.giftUids) ? body.giftUids : (body && body.giftUid ? [body.giftUid] : []);
  const ids = [...new Set(raw.map(String))];
  if (!ids.length) throw new CasinoError('Выберите подарки для ставки');
  if (ids.length > MAX_STAKE_GIFTS) throw new CasinoError(`Не больше ${MAX_STAKE_GIFTS} подарков за ставку`);

  const inv = inventoryOf(user);
  const picked = ids.map((id) => inv.find((g) => g.uid === id));
  if (picked.some((g) => !g)) throw new CasinoError('Подарок не найден', 404);
  if (picked.some((g) => g.status === 'frozen')) throw new CasinoError('Подарок заморожен администратором');
  if (picked.some((g) => g.status !== 'owned')) throw new CasinoError('Подарок находится в заявке на вывод');

  const bet = picked.reduce((sum, g) => sum + helpers.toInt(g.price, 0), 0);
  if (bet < c.settings.minBet) throw new CasinoError(`Минимальная ставка — подарки на ${c.settings.minBet} nights`);
  if (bet > c.settings.maxBet) throw new CasinoError(`Максимальная ставка — подарки на ${c.settings.maxBet} nights`);
  return { picked, bet };
}

/**
 * Consumes staked casino gifts.
 *
 * Casino inventory is isolated from the main xnight gift system. A stake never
 * enters a reusable gift bank and can never reappear as somebody else's prize.
 * Callers that still need a rollback (upgrade mint failure / Crash cancel or
 * restart recovery) keep the picked objects in their own transient escrow.
 */
function consumeStake(user, { picked, bet }) {
  const inv = inventoryOf(user);
  for (const g of picked) {
    inv.splice(inv.indexOf(g), 1);
    g.status = 'consumed';
    g.consumedAt = Date.now();
    logMove('stake', g, { from: who(user), to: 'casino_sink' });
  }
  return { bet, stake: { gifts: picked.map(giftSummary) } };
}

/** Validates and consumes a gift stake. */
function takeStake(user, body) {
  return consumeStake(user, pickStake(user, body));
}

/** Restores a just-consumed stake when the operation must be rolled back. */
function returnStake(user, stake) {
  const inv = inventoryOf(user);
  for (const g of (stake && Array.isArray(stake.picked) ? stake.picked : [])) {
    g.status = 'owned';
    delete g.consumedAt;
    if (!inv.includes(g)) inv.push(g);
    logMove('stake_returned', g, { from: 'casino_escrow', to: who(user) });
  }
}

/** Casino winnings are always virtual casino-only gifts until withdrawal. */
async function obtainGift(user, prize, source) {
  const gift = await mintGift(prize);
  gift.source = source;
  inventoryOf(user).push(gift);
  logMove('mint', gift, { to: who(user), note: source });
  return gift;
}

function giftSummary(g) {
  const up = g.upgrade;
  return {
    uid: g.uid,
    name: g.name,
    type: g.type,
    price: g.price,
    title: up ? up.title : null,
    img: up ? up.img : g.img,
    // Just enough of the collectible to draw its backdrop and pattern.
    upgrade: up ? {
      title: up.title,
      number: up.number,
      img: up.img,
      model: up.model ? { name: up.model.name } : null,
      backdrop: up.backdrop ? { name: up.backdrop.name, centerColor: up.backdrop.centerColor,
        edgeColor: up.backdrop.edgeColor, patternColor: up.backdrop.patternColor } : null,
      pattern: up.pattern ? { name: up.pattern.name, symbolUrl: up.pattern.symbolUrl || null } : null,
    } : null,
  };
}

// ---------------------------------------------------------------------------
// Prizes
// ---------------------------------------------------------------------------

const assetUrl = (kind, gift, name, ext) => `${giftsApi.BASE}/${kind}/${encodeURIComponent(gift)}`
  + (name ? `/${encodeURIComponent(name)}` : '') + ext;

function originalArt(giftKey) {
  return {
    img: `${giftsApi.BASE}/original/${encodeURIComponent(giftKey)}.png?size=256`,
    tgs: `${giftsApi.BASE}/original/${encodeURIComponent(giftKey)}.tgs`,
    jsonUrl: `${giftsApi.BASE}/original/${encodeURIComponent(giftKey)}.json`,
  };
}

function shopItem(itemId) {
  if (!itemId) return null;
  return db.get().shop_items.find((i) => i.id === String(itemId)) || null;
}

/** What a gift of this catalogue entry is worth: shop price, plus the upgrade for a collectible. */
function valueOf(item, upgraded) {
  const base = helpers.toInt(item.price, 0);
  return upgraded ? base + gifts.getUpgradePrice(item) : base;
}

/**
 * Everything a prize derives from its catalogue entry. Prizes created before
 * the catalogue link (`giftKey` + fixed `price`, no `itemId`) still resolve.
 */
function prizeInfo(p) {
  const item = shopItem(p.itemId);
  const giftKey = item ? giftsApi.resolveGiftName(item) : p.giftKey;
  let computed = item ? valueOf(item, p.type !== 'plain') : helpers.toInt(p.price, 0);
  // Black is the most valuable backdrop: priced with the valuation multiplier.
  if (item && p.type === 'black') computed = Math.round(computed * valuation.settings().blackMult);
  const override = helpers.toInt(p.priceOverride, 0);
  const maxSupply = item ? helpers.toInt(item.maxSupply, 0) : 0;
  const soldCount = item ? helpers.toInt(item.soldCount, 0) : 0;
  // A collectible also needs a free number: the shared counter must stay
  // within the edition, so numbers never run past the supply on xnight.
  const counter = item ? helpers.toInt((db.get().giftCounters || {})[item.id], 0) : 0;
  const numbersLeft = !(maxSupply > 0 && p.type !== 'plain' && counter >= maxSupply);
  const art = item && p.type === 'plain' && item.img
    ? { img: item.img, tgs: item.tgs || null, jsonUrl: item.jsonUrl || null }
    : originalArt(giftKey);
  return {
    item,
    giftKey,
    name: p.name || (item && item.name) || giftKey,
    price: override > 0 ? override : computed,
    computedPrice: computed,
    maxSupply,
    soldCount,
    soldOut: (maxSupply > 0 && soldCount >= maxSupply) || !numbersLeft,
    missing: Boolean(p.itemId) && !item,
    hidden: Boolean(item && item.hidden),
    art,
  };
}

/** Public view of a prize, with artwork URLs for the catalogue. */
function prizeView(p) {
  const info = prizeInfo(p);
  return {
    id: p.id,
    itemId: p.itemId || null,
    giftKey: info.giftKey,
    name: info.name,
    type: p.type,
    model: p.model || null,
    pattern: p.pattern || null,
    price: info.price,
    computedPrice: info.computedPrice,
    priceOverride: helpers.toInt(p.priceOverride, 0) || null,
    maxSupply: info.maxSupply,
    soldCount: info.soldCount,
    soldOut: info.soldOut,
    missing: info.missing,
    hidden: info.hidden,
    enabled: p.enabled !== false,
    img: p.type === 'black' && p.model ? assetUrl('model', info.giftKey, p.model, '.png?size=256') : info.art.img,
    patternUrl: p.type === 'black' && p.pattern
      ? assetUrl('symbol', info.giftKey, p.pattern, '.png?size=128') : null,
    backdrop: p.type === 'black' ? BLACK_BACKDROP : null,
  };
}

function listPrizes({ includeDisabled = false } = {}) {
  return state().prizes
    .map(prizeView)
    .filter((p) => includeDisabled || (p.enabled && !p.missing && !p.hidden))
    .sort((a, b) => a.price - b.price);
}

/** The site catalogue, as the prize editor needs it. */
function shopCatalogue() {
  return db.get().shop_items
    .filter((i) => ['gift', 'nft_gift'].includes(String(i.category || 'gift')))
    .map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      giftKey: giftsApi.resolveGiftName(i),
      price: helpers.toInt(i.price, 0),
      upgradePrice: gifts.getUpgradePrice(i),
      maxSupply: helpers.toInt(i.maxSupply, 0),
      soldCount: helpers.toInt(i.soldCount, 0),
      img: i.img || null,
      upgradable: i.upgradable !== false,
      hidden: Boolean(i.hidden),
      tgs: i.tgs || null,
      adminEdited: Boolean(i.adminEdited),
      source: i.source || null,
    }));
}

// ---------------------------------------------------------------------------
// Site shop management
//
// Administrators can hide any catalogue entry (it disappears from the
// messenger shop, the casino shop and the prize pool) and change its prices
// and supply. An edited entry is marked so the catalogue sync never overwrites
// the administrator's decision.
// ---------------------------------------------------------------------------

function applyShopPatch(item, patch) {
  const changes = [];
  const setInt = (field, min) => {
    if (patch[field] == null || patch[field] === '') return;
    const v = helpers.toInt(patch[field], NaN);
    if (!Number.isFinite(v) || v < min) throw new CasinoError(`Неверное значение: ${field}`);
    if (helpers.toInt(item[field], 0) !== v) changes.push(`${field}=${v}`);
    item[field] = v;
  };
  setInt('price', 1);
  setInt('upgradePrice', 1);
  setInt('maxSupply', 0);
  setInt('soldCount', 0);
  if (patch.upgradable != null) {
    const up = Boolean(patch.upgradable);
    if ((item.upgradable !== false) !== up) changes.push(`upgradable=${up}`);
    item.upgradable = up;
  }
  if (patch.hidden != null) {
    const hidden = Boolean(patch.hidden);
    if (Boolean(item.hidden) !== hidden) changes.push(`hidden=${hidden}`);
    item.hidden = hidden;
  }
  if (patch.name != null && String(patch.name).trim()) {
    item.name = String(patch.name).trim().slice(0, 64);
    changes.push('name');
  }
  if (changes.length) item.adminEdited = true;
  return changes;
}

function updateShopItems(ids, patch) {
  const doc = db.get();
  const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  const items = doc.shop_items.filter((i) => wanted.has(i.id));
  if (!items.length) throw new CasinoError('Подарки не найдены', 404);
  const changes = [];
  for (const item of items) {
    const c = applyShopPatch(item, patch);
    if (c.length) changes.push(`${item.id}: ${c.join(' ')}`);
  }
  helpers.sortShopItems(doc.shop_items);
  db.save();
  ws.invalidate('shop', { action: 'admin_updated' });
  return { updated: items.length, changes };
}

/**
 * Adds every gift api.changes.tg knows that the shop does not have yet.
 * The API carries no prices, so new entries take the given defaults and are
 * hidden unless asked otherwise, so an administrator can price them first.
 */
async function importAllGifts({ price, upgradePrice, maxSupply, hidden = true }) {
  const p = helpers.toInt(price, 0);
  const up = helpers.toInt(upgradePrice, 0);
  const max = Math.max(0, helpers.toInt(maxSupply, 0));
  if (p < 1 || up < 1) throw new CasinoError('Укажите цену и цену улучшения больше нуля');

  const get = async (path) => {
    const res = await fetch(giftsApi.BASE + path, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new CasinoError(`api.changes.tg ответил ${res.status}`, 502);
    return res.json();
  };
  const [ids, upgradableList] = await Promise.all([get('/ids'), get('/gifts')]);
  const upgradable = new Set(upgradableList);

  const doc = db.get();
  const known = new Set(doc.shop_items.map((i) => giftsApi.resolveGiftName(i)).filter(Boolean)
    .map((n) => String(n).toLowerCase()));

  const added = [];
  for (const [telegramId, name] of Object.entries(ids)) {
    if (known.has(String(name).toLowerCase()) || known.has(String(telegramId))) continue;
    const enc = encodeURIComponent(name);
    const canUpgrade = upgradable.has(name);
    doc.shop_items.push({
      id: `nft_gift_${telegramId}`,
      name,
      category: 'nft_gift',
      isNft: true,
      giftKey: name,
      telegramId,
      modelKey: 'Original',
      price: p,
      upgradePrice: up,
      maxSupply: max,
      soldCount: 0,
      upgradable: canUpgrade,
      hidden: Boolean(hidden),
      source: 'api.changes.tg',
      desc: max > 0 ? `Лимитированный NFT подарок (Тираж: ${max})` : 'NFT подарок',
      img: `${giftsApi.BASE}/original/${enc}.png?size=256`,
      tgs: `${giftsApi.BASE}/original/${enc}.tgs`,
      jsonUrl: `${giftsApi.BASE}/original/${enc}.json`,
    });
    known.add(String(name).toLowerCase());
    added.push(name);
  }
  helpers.sortShopItems(doc.shop_items);
  db.save();
  ws.invalidate('shop', { action: 'imported' });
  return { added: added.length, names: added, total: Object.keys(ids).length };
}

async function upsertPrize(input, adminLogin) {
  const c = state();
  const type = String(input.type || 'plain');
  const item = shopItem(input.itemId);

  if (!item) throw new CasinoError('Выберите подарок из каталога сайта');
  if (!PRIZE_TYPES.includes(type)) throw new CasinoError('Неизвестный тип приза');

  const giftKey = giftsApi.resolveGiftName(item);
  let model = null;
  let pattern = null;
  if (type !== 'plain') {
    const tables = await giftsApi.getAttributeTables(giftKey);
    if (!tables) throw new CasinoError('api.changes.tg не знает этот подарок или он не улучшаемый');
    if (type === 'black') {
      // Empty = rolled at random for every copy; the backdrop is always Black.
      model = String(input.model || '').trim() || null;
      pattern = String(input.pattern || '').trim() || null;
      if (model && !tables.models.some((m) => m.name === model)) throw new CasinoError('Выберите модель из списка');
      if (pattern && !tables.patterns.some((x) => x.name === pattern)) throw new CasinoError('Выберите узор из списка');
    }
  }

  const existing = input.id ? c.prizes.find((p) => p.id === String(input.id)) : null;
  const prize = existing || { id: uid('prize'), createdAt: new Date().toISOString() };
  Object.assign(prize, {
    itemId: item.id,
    type,
    model,
    pattern,
    priceOverride: Math.max(0, helpers.toInt(input.priceOverride, 0)) || null,
    name: String(input.name || '').trim().slice(0, 64) || null,
    enabled: input.enabled !== false,
    updatedBy: helpers.normHandle(adminLogin),
  });
  delete prize.giftKey;
  delete prize.price;
  if (!existing) c.prizes.push(prize);
  db.save();
  return prizeView(prize);
}

/**
 * Adds every site-shop gift as a prize in one go: a plain one and, for gifts
 * that can be upgraded, a random-upgrade one. Prices come from the shop.
 * Black prizes are left to the admin (they set the price themselves). Gifts
 * that already have a prize of that type are skipped.
 */
async function importAllPrizes(input, adminLogin) {
  const c = state();
  const types = (Array.isArray(input && input.types) ? input.types : ['plain', 'random'])
    .filter((t) => t === 'plain' || t === 'random');
  if (!types.length) throw new CasinoError('Выберите виды призов');
  const includeHidden = Boolean(input && input.includeHidden);
  const has = new Set(c.prizes.map((p) => `${p.itemId}:${p.type}`));
  const items = shopCatalogue().filter((i) => includeHidden || !i.hidden);

  const added = [];
  const skipped = [];
  const failed = [];
  const queue = [];
  for (const item of items) {
    for (const type of types) {
      if (has.has(`${item.id}:${type}`)) { skipped.push(`${item.name}:${type}`); continue; }
      if (type === 'random' && item.upgradable === false) continue;
      queue.push({ item, type });
    }
  }
  // A few at a time: upgrade prizes check the gift on api.changes.tg.
  const work = async () => {
    while (queue.length) {
      const { item, type } = queue.shift();
      try {
        const prize = await upsertPrize({ itemId: item.id, type }, adminLogin);
        has.add(`${item.id}:${type}`);
        added.push(prize);
      } catch (e) {
        failed.push({ name: item.name, type, error: e.message });
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  db.save();
  return { added: added.length, skipped: skipped.length, failed };
}

function removePrize(id) {
  const c = state();
  const before = c.prizes.length;
  c.prizes = c.prizes.filter((p) => p.id !== String(id));
  if (c.prizes.length === before) throw new CasinoError('Приз не найден', 404);
  db.save();
}

function togglePrize(id, enabled) {
  const prize = state().prizes.find((p) => p.id === String(id));
  if (!prize) throw new CasinoError('Приз не найден', 404);
  prize.enabled = Boolean(enabled);
  db.save();
  return prizeView(prize);
}

function availablePrizes(exclude) {
  return state().prizes
    .filter((p) => p.enabled !== false && !(exclude && exclude.has(p.id)))
    .map((p) => ({ p, info: prizeInfo(p) }))
    .filter(({ info }) => !info.missing && !info.hidden && info.price > 0);
}

function isAvailable(p) {
  const info = prizeInfo(p);
  return p.enabled !== false && !info.missing && !info.hidden && info.price > 0;
}

/** The most expensive available prize worth at most `value`; ties are random. */
function prizeFor(value, exclude) {
  const fitting = availablePrizes(exclude).filter(({ info }) => info.price <= value);
  if (!fitting.length) return null;
  const top = Math.max(...fitting.map((f) => f.info.price));
  const best = fitting.filter((f) => f.info.price === top);
  return best[crypto.randomInt(best.length)].p;
}

function attr(entry, extra) {
  return {
    name: entry.name,
    id: entry.id,
    tier: entry.tier,
    rarityPercent: entry.rarityPercent,
    ...extra,
  };
}

/**
 * Turns a prize into a concrete gift. A new copy counts against the catalogue
 * entry's supply, and a collectible takes the next number from the counter the
 * messenger's own upgrades use, so numbering never collides with the site.
 * The `upgrade` block has exactly the shape lib/gifts.js writes.
 */
async function mintGift(prize) {
  const info = prizeInfo(prize);
  if (info.missing) throw new CasinoError('Подарок удалён из каталога сайта');

  const base = {
    uid: uid('cg'),
    prizeId: prize.id,
    itemId: info.item ? info.item.id : null,
    type: prize.type,
    giftKey: info.giftKey,
    name: info.name,
    price: info.price,
    status: 'owned',
    shopSupplyDetached: true,
    wonAt: new Date().toISOString(),
    ...info.art,
    upgrade: null,
  };

  if (prize.type !== 'plain') {
    const tables = await giftsApi.getAttributeTables(info.giftKey);
    if (!tables) throw new CasinoError('Не удалось получить атрибуты подарка', 503);

    let model;
    let pattern;
    let backdrop;
    if (prize.type === 'black') {
      model = prize.model ? tables.models.find((m) => m.name === prize.model) : gifts.weightedPick(tables.models);
      pattern = prize.pattern ? tables.patterns.find((x) => x.name === prize.pattern) : gifts.weightedPick(tables.patterns);
      if (!model || !pattern) throw new CasinoError('Модель или узор приза больше не существуют', 503);
      const listed = tables.backdrops.find((b) => b.name === 'Black');
      backdrop = listed
        ? attr(listed, {
          centerColor: listed.centerColor,
          edgeColor: listed.edgeColor,
          patternColor: listed.patternColor,
          textColor: listed.textColor,
        })
        : { ...BLACK_BACKDROP, id: 'backdrop_black', tier: 'legendary', rarityPercent: null };
    } else {
      model = gifts.weightedPick(tables.models);
      pattern = gifts.weightedPick(tables.patterns);
      const b = gifts.weightedPick(tables.backdrops);
      backdrop = attr(b, {
        centerColor: b.centerColor,
        edgeColor: b.edgeColor,
        patternColor: b.patternColor,
        textColor: b.textColor,
      });
    }

    // Casino collectibles use a casino-local provisional number. They do not
    // reserve a main-site collectible number until withdrawal.
    const counterKey = info.item ? info.item.id : `casino_${info.giftKey}`;
    const counters = state().virtualGiftCounters;
    const number = helpers.toInt(counters[counterKey], 0) + 1;
    counters[counterKey] = number;
    const title = `${(info.item && info.item.name) || info.name} · Casino #${number}`;
    base.upgrade = {
      isUnique: true,
      number,
      slug: gifts.buildSlug((info.item && info.item.name) || info.giftKey, number),
      title,
      attributeSource: tables.source,
      model: attr(model),
      backdrop,
      pattern: attr(pattern, { symbol: null, symbolUrl: pattern.symbolUrl || null }),
      img: model.img,
      tgs: model.tgs,
      jsonUrl: model.jsonUrl,
      upgradedAt: base.wonAt,
      upgradedBy: 'casino',
    };
  }

  return base;
}

const MAX_PAYOUT_GIFTS = 30;

/**
 * Pays winnings worth `value` in casino-only virtual gifts. Nothing is taken
 * from a reusable gift bank and nothing touches the main-site shop supply here.
 * Main-site supply is reserved only if/when the user withdraws a gift.
 */
async function payout(user, value, source) {
  let left = Math.max(0, Number(value) || 0);
  const won = [];
  const failed = new Set();

  const give = async (prize) => {
    try {
      return await obtainGift(user, prize, source);
    } catch (e) {
      log.warn(`casino: prize ${prize.id} could not be issued (${e.message})`);
      failed.add(prize.id);
      return null;
    }
  };

  while (won.length < MAX_PAYOUT_GIFTS && left > 0) {
    const prize = prizeFor(left, failed);
    if (!prize) break;
    const price = prizeInfo(prize).price;
    const gift = await give(prize);
    if (!gift) continue;
    won.push(gift);
    left -= price;
  }

  if (left > 0 && won.length < MAX_PAYOUT_GIFTS) {
    const prizes = availablePrizes(failed).sort((a, b) => a.info.price - b.info.price);
    const cheapest = prizes.length ? prizes[0] : null;
    if (cheapest && rand() < left / cheapest.info.price) {
      const gift = await give(cheapest.p);
      if (gift) won.push(gift);
    }
  }

  const paid = won.reduce((sum, g) => sum + g.price, 0);
  return { value: Math.floor(Number(value) || 0), gifts: won, paid, change: 0 };
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

function record(user, game, stake, mult, result, details) {
  const bet = stake.bet;
  const c = state();
  const entry = {
    id: uid('bet'),
    userKey: userKey(user),
    login: helpers.normHandle(user.login),
    game,
    bet,
    mult,
    value: result.value,
    paid: result.paid || 0,
    gifts: (result.gifts || []).map(giftSummary),
    stake: stake.stake,
    details: details || null,
    at: Date.now(),
  };
  c.ledger.push(entry);
  if (c.ledger.length > LEDGER_LIMIT) c.ledger.splice(0, c.ledger.length - LEDGER_LIMIT);

  c.totals.wagered += bet;
  c.totals.returned += result.paid || 0;
  c.totals.bets += 1;
  noteResult(user, entry);
  const g = c.totals.byGame[game] || (c.totals.byGame[game] = { wagered: 0, returned: 0, bets: 0 });
  g.wagered += bet;
  g.returned += result.paid || 0;
  g.bets += 1;
  return entry;
}

// ---------------------------------------------------------------------------
// Live feed and records
//
// Every settled round feeds the public wins strip and the all-time records of
// the biggest win (most gift value received) and biggest loss (stake value
// minus what came back).
// ---------------------------------------------------------------------------

const FEED_LIMIT = 60;

function publicEntry(user, e) {
  const top = (e.gifts || []).slice().sort((a, b) => b.price - a.price)[0] || null;
  const stakeTop = e.stake && e.stake.gifts ? e.stake.gifts.slice().sort((a, b) => b.price - a.price)[0] : null;
  return {
    id: e.id,
    at: e.at,
    login: e.login,
    name: user.name || user.login,
    avatar: user.avatarImg || null,
    game: e.game,
    bet: e.bet,
    mult: e.mult,
    paid: e.paid || 0,
    loss: Math.max(0, e.bet - (e.paid || 0)),
    gifts: (e.gifts || []).length,
    top,
    stakeTop,
    caseName: e.stake && e.stake.caseName ? e.stake.caseName : null,
  };
}

function noteResult(user, entry) {
  const c = state();
  const pub = publicEntry(user, entry);
  // The slot spins fast: only notable wins (×5 and more) go to the strip.
  if (pub.paid > 0 && !(entry.game === 'slots' && entry.mult < 5)) {
    c.feed.push(pub);
    if (c.feed.length > FEED_LIMIT) c.feed.splice(0, c.feed.length - FEED_LIMIT);
  }
  if (pub.paid > 0 && (!c.records.bigWin || pub.paid > c.records.bigWin.paid)) c.records.bigWin = pub;
  if (pub.loss > 0 && (!c.records.bigLoss || pub.loss > c.records.bigLoss.loss)) c.records.bigLoss = pub;
}

/** The wins strip and the records, all-time and for the last 24 hours. */
function liveView() {
  const c = state();
  const since = Date.now() - 24 * 3600 * 1000;
  let dayWin = null;
  let dayLoss = null;
  const users = new Map(db.get().users.map((u) => [userKey(u), u]));
  for (let i = c.ledger.length - 1; i >= 0; i -= 1) {
    const e = c.ledger[i];
    if (e.at < since) break;
    const paid = e.paid || 0;
    const loss = Math.max(0, e.bet - paid);
    if (paid > 0 && (!dayWin || paid > dayWin.paid)) dayWin = e;
    if (loss > 0 && (!dayLoss || loss > Math.max(0, dayLoss.bet - (dayLoss.paid || 0)))) dayLoss = e;
  }
  const pub = (e) => (e ? publicEntry(users.get(e.userKey) || { login: e.login }, e) : null);
  return {
    feed: c.feed.slice(-30).reverse(),
    records: {
      day: { win: pub(dayWin), loss: pub(dayLoss) },
      all: { win: c.records.bigWin || null, loss: c.records.bigLoss || null },
    },
  };
}

// One casino action at a time per player: every state change runs through
// here, so double clicks, parallel tabs or scripts cannot interleave.
const userLocks = new Map();
function withUserLock(key, fn) {
  const k = String(key);
  const prev = userLocks.get(k) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  userLocks.set(k, tail);
  tail.then(() => { if (userLocks.get(k) === tail) userLocks.delete(k); });
  return run;
}

function historyOf(user, limit = 30) {
  const key = userKey(user);
  return state().ledger.filter((e) => e.userKey === key).slice(-limit).reverse();
}

// ---------------------------------------------------------------------------
// Dice
// ---------------------------------------------------------------------------

async function playDice(user, body) {
  const { target: rawTarget, mode } = body;
  const target = helpers.toInt(rawTarget, 50);
  if (target < 2 || target > 98) throw new CasinoError('Порог должен быть от 2 до 98');
  const over = mode !== 'under';
  const stake = takeStake(user, body);
  const { bet } = stake;

  const chance = over ? 100 - target : target;
  const mult = floor2((rtpFor('dice') * 100) / chance);
  const roll = crypto.randomInt(10000) / 100;
  const win = over ? roll > target : roll < target;

  const result = win ? await payout(user, bet * mult, 'dice') : { value: 0, gifts: [], paid: 0, change: 0 };
  record(user, 'dice', stake, win ? mult : 0, result, { roll, target, mode: over ? 'over' : 'under' });
  db.save();
  return { roll, win, mult, target, mode: over ? 'over' : 'under', ...result };
}

// ---------------------------------------------------------------------------
// Plinko
// ---------------------------------------------------------------------------

async function playPlinko(user, body) {
  const risk = Object.prototype.hasOwnProperty.call(PLINKO_TABLES, body.risk) ? body.risk : 'low';
  const stake = takeStake(user, body);
  const { bet } = stake;

  const path = Array.from({ length: PLINKO_ROWS }, () => crypto.randomInt(2));
  const bucket = path.reduce((a, b) => a + b, 0);
  const mult = plinkoTables()[risk][bucket];

  const result = await payout(user, bet * mult, 'plinko');
  record(user, 'plinko', stake, mult, result, { risk, bucket });
  db.save();
  return { path, bucket, mult, risk, ...result };
}

// ---------------------------------------------------------------------------
// Slot «Gift Bonanza» (maths in lib/casinoSlots.js)
//
// Unlike the other games the slot is bet in nights, like cases, so a player can
// spin again and again without picking gifts each time. Wins go to the
// player's slot bank: it is spent first on the next bets and can be collected
// at any time — as gifts, through the same payout as every other game.
// A whole round, free spins included, is settled in one request.
// ---------------------------------------------------------------------------

const SLOT_BETS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
const SLOT_MODES = ['normal', 'ante', 'buy'];

function slotScale() {
  return rtpFor('slots') / SLOT_BASE_RTP;
}

function slotBets() {
  const s = state().settings;
  const list = SLOT_BETS.filter((b) => b >= s.minBet && b <= s.maxBet);
  return list.length ? list : [Math.max(1, s.minBet)];
}

function slotBankOf(user) {
  return floor2(Number(state().slotBank[userKey(user)]) || 0);
}

function setSlotBank(user, value) {
  const v = floor2(Math.max(0, value));
  if (v > 0) state().slotBank[userKey(user)] = v;
  else delete state().slotBank[userKey(user)];
}

function slotsView(user) {
  return { config: slots.describe(slotScale()), bets: slotBets(), bank: slotBankOf(user) };
}

/** A spin as the player page replays it: cells, bursts, drops, wins in bets. */
function slotSpinView(sp) {
  return {
    grid: sp.grid,
    steps: sp.steps.map((st) => ({ wins: st.wins, burst: st.burst, drops: st.drops, win: floor2(st.win) })),
    scatters: sp.scatters,
    scatterWin: sp.scatterWin,
    multSum: sp.multSum,
    lineWin: floor2(sp.lineWin),
    win: floor2(sp.win),
    retrigger: sp.retrigger || 0,
  };
}

async function playSlots(user, body) {
  const c = state();
  if (!c.settings.enabled) throw new CasinoError('Казино временно закрыто');
  const bet = helpers.toInt(body && body.bet, 0);
  // Owners may stake any amount; everyone else picks from the preset list.
  const ownerBet = roles.rankOf(user) >= 4 && Number.isSafeInteger(bet) && bet > 0;
  if (!ownerBet && !slotBets().includes(bet)) throw new CasinoError('Выберите ставку из списка');
  const mode = SLOT_MODES.includes(body && body.mode) ? body.mode : 'normal';
  const cost = floor2(bet * (mode === 'buy' ? slots.BUY_COST : mode === 'ante' ? slots.ANTE_COST : 1));

  // The slot bank pays first, the xnight balance the rest. The balance is whole
  // nights, so the change of a fractional cost (ante 62.5) goes to the bank.
  const bank = slotBankOf(user);
  const points = balanceOf(user);
  if (bank + points < cost) throw new CasinoError(`Недостаточно nights. Нужно ${Math.ceil(cost)}`);
  const fromBank = Math.min(bank, cost);
  const fromPoints = Math.ceil(cost - fromBank);
  const change = floor2(fromPoints - (cost - fromBank));

  const round = slots.playRound(rand, { mode, k: slotScale() });
  const win = floor2(round.win * bet);
  // Runs under the per-player lock, so the balance checked above still holds.
  user.points = points - fromPoints;
  setSlotBank(user, bank - fromBank + change + win);

  const freeSpins = round.free ? round.free.spins.length : 0;
  record(user, 'slots', { bet: cost, stake: { stars: cost, slots: mode, bet } }, floor2(win / cost),
    { value: win, paid: win, gifts: [], change: 0 },
    { mode, bet, bonus: Boolean(round.free), freeSpins, capped: round.capped });
  db.save();
  return {
    bet,
    mode,
    cost,
    fromBank: floor2(fromBank - change), // net: what the bank lost before the win
    win,
    mult: floor2(round.win),
    capped: round.capped,
    base: slotSpinView(round.base),
    free: round.free ? {
      awarded: round.free.awarded,
      win: floor2(round.free.win),
      spins: round.free.spins.map(slotSpinView),
    } : null,
    bank: slotBankOf(user),
  };
}

/** Pays the slot bank out in gifts and empties it. */
async function collectSlots(user) {
  const value = slotBankOf(user);
  if (value <= 0) throw new CasinoError('Банк слота пуст');
  if (!availablePrizes().length) {
    throw new CasinoError('Сейчас нет подарков для выплаты — попробуйте позже');
  }
  const result = await payout(user, value, 'slots');
  setSlotBank(user, 0);
  db.save();
  return { ...result, bank: 0 };
}

// ---------------------------------------------------------------------------
// Mines
// ---------------------------------------------------------------------------

function minesMult(opened, mines) {
  let m = rtpFor('mines');
  for (let i = 0; i < opened; i += 1) m *= (MINES_CELLS - i) / (MINES_CELLS - mines - i);
  return floor2(m);
}

function minesView(g, reveal) {
  return {
    id: g.id,
    game: 'mines',
    bet: g.bet,
    mines: g.mines,
    opened: g.opened,
    status: g.status,
    mult: g.opened.length ? minesMult(g.opened.length, g.mines) : 1,
    nextMult: g.opened.length < MINES_CELLS - g.mines ? minesMult(g.opened.length + 1, g.mines) : null,
    bombs: reveal ? g.bombs : undefined,
  };
}

function activeGame(user, kind) {
  const g = state().games[userKey(user)];
  return g && g.game === kind && g.status === 'running' ? g : null;
}

function startMines(user, body) {
  const rawMines = body.mines;
  const c = state();
  const current = c.games[userKey(user)];
  if (current && current.status === 'running') throw new CasinoError('Сначала завершите текущую игру');

  const minMines = Math.min(24, Math.max(1, helpers.toInt(c.settings.minMines, 7)));
  const mines = helpers.toInt(rawMines, minMines);
  if (mines < minMines || mines > 24) throw new CasinoError(`Количество мин — от ${minMines} до 24`);
  const { bet, stake } = takeStake(user, body);

  const bombs = new Set();
  while (bombs.size < mines) bombs.add(crypto.randomInt(MINES_CELLS));

  const g = {
    id: uid('mines'),
    game: 'mines',
    bet,
    stake,
    mines,
    bombs: [...bombs],
    opened: [],
    status: 'running',
    startedAt: Date.now(),
  };
  c.games[userKey(user)] = g;
  db.save();
  return minesView(g, false);
}

async function revealMine(user, { cell: rawCell }) {
  const g = activeGame(user, 'mines');
  if (!g) throw new CasinoError('Нет активной игры');
  const cell = helpers.toInt(rawCell, -1);
  if (cell < 0 || cell >= MINES_CELLS) throw new CasinoError('Неверная клетка');
  if (g.opened.includes(cell)) return { ...minesView(g, false), cell, safe: true };

  if (g.bombs.includes(cell)) {
    g.status = 'lost';
    const result = { value: 0, gifts: [], paid: 0, change: 0 };
    record(user, 'mines', g, 0, result, { mines: g.mines, opened: g.opened.length });
    db.save();
    return { ...minesView(g, true), cell, safe: false, ...result };
  }

  g.opened.push(cell);
  if (g.opened.length === MINES_CELLS - g.mines) {
    const settled = await cashoutMines(user);
    return { ...settled, cell, safe: true };
  }
  db.save();
  return { ...minesView(g, false), cell, safe: true };
}

async function cashoutMines(user) {
  const g = activeGame(user, 'mines');
  if (!g) throw new CasinoError('Нет активной игры');
  if (!g.opened.length) throw new CasinoError('Откройте хотя бы одну клетку');
  g.status = 'won';
  const mult = minesMult(g.opened.length, g.mines);
  const result = await payout(user, g.bet * mult, 'mines');
  record(user, 'mines', g, mult, result, { mines: g.mines, opened: g.opened.length });
  db.save();
  return { ...minesView(g, true), ...result };
}

// ---------------------------------------------------------------------------
// Crash
//
// Each player flies their own round. The crash point is drawn at start and
// kept server-side; the multiplier at any moment follows from the server clock,
// so a cash-out is judged by when it arrives, not by what the client claims.
// ---------------------------------------------------------------------------

function crashPoint() {
  // P(point ≥ x) = RTP / x; a draw below 1 is an instant crash at ×1.00.
  return Math.min(CRASH_MAX, Math.max(1, floor2(rtpFor('crash') / (1 - rand()))));
}

const crashMultAt = (ms) => floor2(Math.exp(CRASH_K * Math.max(0, ms)));

function crashView(g, now) {
  const elapsed = now - g.startedAt;
  const view = {
    id: g.id,
    game: 'crash',
    bet: g.bet,
    auto: g.auto,
    status: g.status,
    elapsed,
    k: CRASH_K,
    mult: g.status === 'running' ? Math.min(crashMultAt(elapsed), g.point) : g.cashedAt || g.point,
  };
  if (g.status !== 'running') {
    view.crashPoint = g.point;
    view.cashedAt = g.cashedAt || null;
  }
  return view;
}

/**
 * Brings a crash round up to date: pays an auto cash-out that has been passed
 * and ends a round whose crash point has been reached.
 */
async function settleCrash(user, g, now, manual) {
  if (g.status !== 'running') return null;
  const m = crashMultAt(now - g.startedAt);

  let cashAt = null;
  if (g.auto && g.auto <= g.point && m >= g.auto) cashAt = g.auto;
  else if (manual && m < g.point) cashAt = m;

  if (cashAt) {
    g.status = 'won';
    g.cashedAt = cashAt;
    const result = await payout(user, g.bet * cashAt, 'crash');
    record(user, 'crash', g, cashAt, result, { crashPoint: g.point });
    db.save();
    return result;
  }
  if (m >= g.point) {
    g.status = 'lost';
    const result = { value: 0, gifts: [], paid: 0, change: 0 };
    record(user, 'crash', g, 0, result, { crashPoint: g.point });
    db.save();
    return result;
  }
  return null;
}

function startCrash(user, body) {
  const rawAuto = body.auto;
  const c = state();
  const current = c.games[userKey(user)];
  if (current && current.status === 'running') throw new CasinoError('Сначала завершите текущую игру');

  const auto = Number(rawAuto);
  const { bet, stake } = takeStake(user, body);
  const g = {
    id: uid('crash'),
    game: 'crash',
    bet,
    stake,
    auto: Number.isFinite(auto) && auto >= 1.01 ? floor2(auto) : null,
    point: crashPoint(),
    status: 'running',
    startedAt: Date.now(),
  };
  c.games[userKey(user)] = g;
  db.save();
  return crashView(g, g.startedAt);
}

async function crashState(user, { manual = false } = {}) {
  const g = state().games[userKey(user)];
  if (!g || g.game !== 'crash') return null;
  const now = Date.now();
  if (manual && g.status !== 'running') throw new CasinoError('Раунд уже завершён');
  const result = await settleCrash(user, g, now, manual);
  return { ...crashView(g, now), ...(result || {}) };
}

/** Settles any finished crash round, e.g. when the player closed the tab. */
async function settleStale(user) {
  const g = state().games[userKey(user)];
  if (g && g.game === 'crash' && g.status === 'running') await settleCrash(user, g, Date.now(), false);
}

function currentGameView(user) {
  const g = state().games[userKey(user)];
  if (!g || g.status !== 'running') return null;
  return g.game === 'mines' ? minesView(g, false) : crashView(g, Date.now());
}

// ---------------------------------------------------------------------------
// Shop and inventory
// ---------------------------------------------------------------------------



// ---------------------------------------------------------------------------
// Deposits from the profile
//
// A gift from the player's profile (`receivedGifts`) can be moved into the
// casino, where it is worth its catalogue value and can be staked, sold or
// withdrawn again. The original record travels with it unchanged.
// ---------------------------------------------------------------------------

function giftType(rec) {
  if (!rec.upgrade) return 'plain';
  return rec.upgrade.backdrop && rec.upgrade.backdrop.name === 'Black' ? 'black' : 'random';
}

/** Casino value of a profile gift, or null when its catalogue entry is gone. */
function depositValue(rec) {
  const item = shopItem(rec.itemId);
  return item ? valueOf(item, Boolean(rec.upgrade)) : null;
}

// ---------------------------------------------------------------------------
// Anti-dupe
//
// A gift record lives in exactly one place: a profile (`receivedGifts`), a
// player's casino inventory, or the casino bank. Every transfer between them
// is synchronous (no await between the check and the move) and runs under the
// player's lock, the record keeps its id across moves, and a collectible's
// number is unique per catalogue entry. The scan below finds anything that
// breaks those rules; deposits and withdrawals refuse to create a new one.
// ---------------------------------------------------------------------------

function giftNumber(g) {
  const n = g && g.upgrade && Number(g.upgrade.number);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Every place a gift record currently lives. */
function allGiftLocations() {
  const doc = db.get();
  const c = state();
  const byKey = new Map(doc.users.map((u) => [userKey(u), u]));
  const out = [];
  for (const u of doc.users) {
    for (const g of Array.isArray(u.receivedGifts) ? u.receivedGifts : []) {
      out.push({ where: 'profile', user: u, gift: g, giftId: String(g.id), itemId: g.itemId, number: giftNumber(g) });
    }
  }
  for (const [key, list] of Object.entries(c.inventory)) {
    for (const g of Array.isArray(list) ? list : []) {
      out.push({ where: 'casino', user: byKey.get(key) || null, userKey: key, gift: g,
        giftId: g.original ? String(g.original.id) : null, itemId: g.itemId, number: giftNumber(g) });
    }
  }
  return out;
}

/** Collectible numbers held only in casino player inventories. */
function numbersHeld(itemId) {
  const target = String(itemId || '');
  const numbers = new Set();
  for (const loc of allGiftLocations()) {
    if (loc.where !== 'profile' && String(loc.itemId) === target && loc.number) numbers.add(loc.number);
  }
  return numbers;
}

function locationView(loc) {
  const g = loc.gift;
  return {
    where: loc.where,
    login: loc.user ? loc.user.login : null,
    uid: g.uid || null,
    giftId: loc.giftId,
    itemId: loc.itemId,
    number: loc.number,
    name: g.upgrade ? g.upgrade.title : g.name,
    price: helpers.toInt(g.price, 0) || null,
    status: g.status || (loc.where === 'profile' ? 'profile' : null),
    img: g.upgrade ? g.upgrade.img : g.img,
  };
}

/** Groups of records that should be one: same gift id, or same item + number. */
function findDuplicates() {
  const locs = allGiftLocations();
  const groups = [];
  const byId = new Map();
  const byNumber = new Map();
  for (const loc of locs) {
    if (loc.giftId) {
      if (!byId.has(loc.giftId)) byId.set(loc.giftId, []);
      byId.get(loc.giftId).push(loc);
    }
    if (loc.number && loc.itemId) {
      const key = `${loc.itemId}#${loc.number}`;
      if (!byNumber.has(key)) byNumber.set(key, []);
      byNumber.get(key).push(loc);
    }
  }
  for (const [key, list] of byId) {
    if (list.length > 1) groups.push({ kind: 'id', key, locations: list.map(locationView) });
  }
  for (const [key, list] of byNumber) {
    // Same record seen twice is already reported above.
    const ids = new Set(list.map((l) => l.giftId || l.gift.uid));
    if (list.length > 1 && ids.size > 1) groups.push({ kind: 'number', key, locations: list.map(locationView) });
  }
  return groups;
}

/** Refuses a move that would leave two copies of one gift. */
function assertUnique(rec, { ignore } = {}) {
  const id = String(rec.id);
  const n = giftNumber(rec);
  for (const loc of allGiftLocations()) {
    if (ignore && loc.gift === ignore) continue;
    if (loc.giftId === id && loc.gift !== rec) {
      throw new CasinoError('Этот подарок уже находится в другом месте — обратитесь к администратору (антидюп)', 409);
    }
    if (n && loc.number === n && String(loc.itemId) === String(rec.itemId) && loc.gift !== rec && loc.giftId !== id) {
      throw new CasinoError(`Номер #${n} этого подарка уже занят другим экземпляром — обратитесь к администратору (антидюп)`, 409);
    }
  }
}

// ---------------------------------------------------------------------------
// Main-site supply boundary
// ---------------------------------------------------------------------------

function catalogueItemForCasinoGift(gift) {
  if (!gift || !gift.itemId) return null;
  return db.get().shop_items.find((item) => String(item.id) === String(gift.itemId)) || null;
}

/** Return one issued main-site unit to shop circulation when it enters casino. */
function detachGiftFromShopSupply(gift, reason = 'casino_detach') {
  if (!gift || gift.shopSupplyDetached) return false;
  const item = catalogueItemForCasinoGift(gift);
  let released = false;
  if (item) {
    const before = helpers.toInt(item.soldCount, 0);
    if (before > 0) {
      item.soldCount = before - 1;
      released = true;
    }
    ws.invalidate('shop', { itemId: item.id, action: 'casino_supply_released' });
  }
  gift.shopSupplyDetached = true;
  gift.detachedAt = new Date().toISOString();
  gift.detachedReason = reason;
  return released;
}

function mainProfileNumbers(itemId) {
  const target = String(itemId || '');
  const out = new Set();
  for (const user of db.get().users || []) {
    for (const rec of Array.isArray(user.receivedGifts) ? user.receivedGifts : []) {
      if (String(rec && rec.itemId || '') !== target) continue;
      const n = rec && rec.upgrade && Number(rec.upgrade.number);
      if (Number.isSafeInteger(n) && n > 0) out.add(n);
    }
  }
  return out;
}

function allocateMainCollectibleNumber(item) {
  const doc = db.get();
  const maxSupply = helpers.toInt(item && item.maxSupply, 0);
  const taken = mainProfileNumbers(item.id);
  if (maxSupply > 0) {
    for (let n = 1; n <= maxSupply; n += 1) {
      if (!taken.has(n)) return n;
    }
    throw new CasinoError('Свободных номеров этого подарка в тираже сейчас нет');
  }
  let n = helpers.toInt((doc.giftCounters || {})[item.id], 0) + 1;
  while (taken.has(n)) n += 1;
  return n;
}

/** Reserve a main-site unit only at the exact moment of withdrawal. */
function attachGiftToShopSupplyForWithdrawal(gift) {
  const item = catalogueItemForCasinoGift(gift);
  if (!item) return null;
  const maxSupply = helpers.toInt(item.maxSupply, 0);
  const sold = helpers.toInt(item.soldCount, 0);
  if (maxSupply > 0 && sold >= maxSupply) {
    throw new CasinoError('Тираж этого подарка в магазине сейчас закончился');
  }
  item.soldCount = sold + 1;
  if (!db.get().giftCounters || typeof db.get().giftCounters !== 'object') db.get().giftCounters = {};
  if (gift.upgrade && !gift.original) {
    const number = allocateMainCollectibleNumber(item);
    const upgrade = { ...gift.upgrade };
    upgrade.number = number;
    upgrade.title = `${item.name || gift.name} #${number}`;
    upgrade.slug = gifts.buildSlug(item.name || gift.name, number);
    gift.upgrade = upgrade;
    db.get().giftCounters[item.id] = Math.max(helpers.toInt(db.get().giftCounters[item.id], 0), number);
  }
  gift.shopSupplyDetached = false;
  ws.invalidate('shop', { itemId: item.id, action: 'casino_withdraw_reserved' });
  return item;
}

/** One-time migration: destroy old gift bank and detach all casino-held gifts. */
function migrateDetachedCasinoInventory() {
  const c = state();
  if (!c.migrations || typeof c.migrations !== 'object') c.migrations = {};
  if (c.migrations.detachedInventoryV1) return c.migrations.detachedInventoryV1;
  let released = 0;
  let inventoryGifts = 0;
  let bankGifts = 0;
  for (const list of Object.values(c.inventory || {})) {
    for (const gift of Array.isArray(list) ? list : []) {
      inventoryGifts += 1;
      if (detachGiftFromShopSupply(gift, 'migration_inventory')) released += 1;
    }
  }
  for (const gift of Array.isArray(c.pool) ? c.pool : []) {
    bankGifts += 1;
    if (detachGiftFromShopSupply(gift, 'migration_bank_destroyed')) released += 1;
  }
  c.pool = [];
  const result = { at: new Date().toISOString(), released, inventoryGifts, bankGifts };
  c.migrations.detachedInventoryV1 = result;
  log.info(`casino: detached inventory migration released=${released} inventory=${inventoryGifts} bank=${bankGifts}`);
  db.save();
  return result;
}

// ---------------------------------------------------------------------------
// Profile gifts: valuation and deposits
//
// The player's xnight gifts are shown in the casino with an estimated value
// (lib/casinoValue.js). Depositing moves the very record into the casino and
// stamps the value on it: a gift keeps that value for good, so taking it out
// and bringing it back can never revalue it upwards.
// ---------------------------------------------------------------------------

/** Value of a profile record: its stamp, an admin override, or the estimate. */
async function giftValue(rec) {
  const override = helpers.toInt(state().valueOverrides[String(rec.id)], 0);
  if (override > 0) return { value: override, source: 'override', estimate: null };
  const stamped = helpers.toInt(rec.casinoValue, 0);
  if (stamped > 0) return { value: stamped, source: 'stamp', estimate: null };
  const est = await valuation.estimate(rec);
  if (!est) return null;
  return { value: est.value, source: 'estimate', estimate: est };
}

async function mapLimited(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next;
      next += 1;
      out[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

function listedGiftIds(user) {
  const listings = Array.isArray(user.usernameMarketListings) ? user.usernameMarketListings : [];
  return new Set(listings.filter((l) => l && l.type === 'gift').map((l) => String(l.giftId || '')));
}

/** The player's xnight gifts with their casino value and whether they can go in. */
async function profileGifts(user) {
  const list = (Array.isArray(user.receivedGifts) ? user.receivedGifts : []).slice().reverse();
  const listed = listedGiftIds(user);
  const values = await mapLimited(list, 6, (rec) => giftValue(rec).catch(() => null));
  return list.map((rec, i) => {
    const v = values[i];
    let blocked = null;
    if (listed.has(String(rec.id))) blocked = 'Выставлен на маркет — сначала снимите его';
    else if (!v) blocked = 'Нет в каталоге магазина — оценить нельзя';
    else {
      try { assertUnique(rec); } catch (e) { blocked = e.message; }
    }
    return {
      id: rec.id,
      itemId: rec.itemId,
      name: rec.name,
      type: giftType(rec),
      img: rec.img,
      upgrade: rec.upgrade || null,
      price: v ? v.value : null,
      valueSource: v ? v.source : null,
      estimate: v ? v.estimate : null,
      onMarket: listed.has(String(rec.id)),
      blocked,
    };
  });
}

/**
 * Deposits profile gifts into the casino. Values are worked out first (that
 * may fetch artwork); the moves themselves happen afterwards in one
 * synchronous step, after re-checking that every gift is still there.
 */
async function depositGifts(user, giftIds) {
  const c = state();
  if (!c.settings.enabled) throw new CasinoError('Казино временно закрыто');
  if (c.settings.depositsEnabled === false) throw new CasinoError('Внесение подарков временно отключено');
  const ids = [...new Set((Array.isArray(giftIds) ? giftIds : [giftIds]).map(String))].filter(Boolean);
  if (!ids.length) throw new CasinoError('Выберите подарки');
  if (ids.length > 50) throw new CasinoError('Не больше 50 подарков за раз');

  const find = (id) => (Array.isArray(user.receivedGifts) ? user.receivedGifts : []).find((g) => String(g.id) === id);
  const values = new Map();
  for (const id of ids) {
    const rec = find(id);
    if (!rec) throw new CasinoError('Подарок не найден в профиле', 404);
    const v = await giftValue(rec);
    if (!v) throw new CasinoError(`«${rec.name || 'Подарок'}» нельзя внести: его нет в каталоге магазина`);
    values.set(id, v.value);
  }

  // From here on: no awaits. The xnight market or a transfer may have moved a
  // gift while values were being computed, so everything is checked again.
  const listed = listedGiftIds(user);
  const recs = ids.map((id) => {
    const rec = find(id);
    if (!rec) throw new CasinoError('Подарок больше не в профиле — обновите страницу', 409);
    if (listed.has(id)) throw new CasinoError(`«${rec.name || 'Подарок'}» выставлен на маркет — сначала снимите его`);
    assertUnique(rec);
    return rec;
  });

  const deposited = [];
  // Gifts leave the profile below; their pins, order and listings go with them.
  const tidy = () => helpers.pruneGiftRefs(user);
  for (const rec of recs) {
    const list = user.receivedGifts;
    list.splice(list.indexOf(rec), 1);
    if (Array.isArray(user.inventory)) {
      const i = user.inventory.indexOf(rec.itemId);
      if (i !== -1) user.inventory.splice(i, 1);
    }
    const price = values.get(String(rec.id));
    rec.casinoValue = price;
    const gift = {
      uid: uid('cg'),
      itemId: rec.itemId,
      giftKey: giftsApi.resolveGiftName(shopItem(rec.itemId)),
      type: giftType(rec),
      name: rec.name || 'Подарок',
      price,
      status: 'owned',
      wonAt: new Date().toISOString(),
      img: rec.img || null,
      tgs: rec.tgs || null,
      jsonUrl: rec.jsonUrl || null,
      upgrade: rec.upgrade || null,
      source: 'deposit',
      original: rec,
    };
    detachGiftFromShopSupply(gift, 'deposit');
    inventoryOf(user).push(gift);
    logMove('deposit', gift, { from: `${who(user)} (xnight)`, to: who(user) });
    deposited.push(gift);
  }
  tidy();
  db.save();
  return deposited;
}

/**
 * Sells casino gifts for nights (the xnight balance, user.points). A sold gift
 * is not destroyed: it goes to the bank and is paid out again, so its number
 * stays unique. The price is the gift's casino value times `sellRate`.
 */
function sellGifts(user, uids) {
  const c = state();
  if (!c.settings.enabled) throw new CasinoError('Казино временно закрыто');
  if (c.settings.sellEnabled === false) throw new CasinoError('Продажа подарков временно отключена');
  const ids = [...new Set((Array.isArray(uids) ? uids : [uids]).map(String))].filter(Boolean);
  if (!ids.length) throw new CasinoError('Выберите подарки');
  if (ids.length > 1000) throw new CasinoError('Не больше 1000 подарков за раз');
  const rate = Math.min(1, Math.max(0, Number(c.settings.sellRate) || 0));
  if (!rate) throw new CasinoError('Продажа подарков отключена');

  const inv = inventoryOf(user);
  // O(1) lookup so selling many gifts at once does not get quadratic.
  const byUid = new Map(inv.map((g) => [g.uid, g]));
  const picked = ids.map((id) => {
    const g = byUid.get(id);
    if (!g) throw new CasinoError('Подарок не найден', 404);
    if (g.status !== 'owned') throw new CasinoError(`«${g.name}» сейчас нельзя продать`);
    return g;
  });

  let total = 0;
  const sold = [];
  for (const g of picked) {
    const price = Math.floor(helpers.toInt(g.price, 0) * rate);
    g.status = 'consumed';
    g.consumedAt = Date.now();
    logMove('sell', g, { from: who(user), to: 'casino_sink', note: `${price} nights` });
    total += price;
    sold.push({ ...giftSummary(g), paid: price });
  }
  // Remove all sold gifts in one pass instead of a splice per item.
  const soldIds = new Set(ids);
  const kept = inv.filter((g) => !soldIds.has(g.uid));
  inv.length = 0;
  inv.push(...kept);
  user.points = helpers.toInt(user.points, 0) + total;
  c.totals.sold = (c.totals.sold || 0) + total;
  db.save();
  return { sold, total, balance: user.points };
}


// ---------------------------------------------------------------------------
// Catalogue sync with the main site
//
// When the casino runs inside the xnight.online server it already shares the
// shop, supply and numbering. A separate copy (local development) can mirror
// them from `CATALOG_SYNC_URL`: prices and supply come from the shop, and
// collectible counters only ever move forward, so numbers never repeat.
// ---------------------------------------------------------------------------

/** What another copy of the casino reads to stay in step with this one. */
function catalogExport() {
  const doc = db.get();
  return { items: doc.shop_items, counters: doc.giftCounters || {} };
}

async function syncCatalog(baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) throw new CasinoError('Адрес синхронизации не задан (CATALOG_SYNC_URL)');

  const get = async (path) => {
    const res = await fetch(base + path, { signal: AbortSignal.timeout(20000), headers: { accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new CasinoError(`${base} ответил ${res.status}`, 502);
    return res.json();
  };

  let remote = await get('/api/casino/catalog');
  const hasCounters = Boolean(remote && remote.counters);
  if (!remote) remote = await get('/api/shop/items');
  if (!remote || !Array.isArray(remote.items)) throw new CasinoError('Не удалось получить каталог', 502);

  const doc = db.get();
  let added = 0;
  let updated = 0;
  const keyOf = (i) => String(giftsApi.resolveGiftName(i) || '').toLowerCase();
  let replaced = 0;
  for (const r of remote.items) {
    if (!r || !r.id) continue;
    const local = doc.shop_items.find((i) => i.id === r.id);
    if (!local) {
      // A gift imported here from api.changes.tg before the site had it: the
      // site's entry wins while the import is untouched (not edited, none sold),
      // otherwise the local entry stays and the site's is not duplicated.
      const twin = doc.shop_items.find((i) => i.source === 'api.changes.tg' && keyOf(i) && keyOf(i) === keyOf(r));
      if (twin) {
        if (twin.adminEdited || helpers.toInt(twin.soldCount, 0) > 0) continue;
        doc.shop_items.splice(doc.shop_items.indexOf(twin), 1);
        replaced += 1;
      }
      doc.shop_items.push({ ...r });
      added += 1;
      continue;
    }
    // Copies sold here count too, so supply never goes backwards.
    const sold = Math.max(helpers.toInt(local.soldCount, 0), helpers.toInt(r.soldCount, 0));
    // Prices, supply and visibility an administrator set here win over the source.
    if (local.adminEdited) local.soldCount = sold;
    else Object.assign(local, r, { soldCount: sold });
    updated += 1;
  }
  helpers.sortShopItems(doc.shop_items);

  let counters = 0;
  if (hasCounters) {
    if (!doc.giftCounters || typeof doc.giftCounters !== 'object') doc.giftCounters = {};
    for (const [key, value] of Object.entries(remote.counters)) {
      const n = helpers.toInt(value, 0);
      if (n > helpers.toInt(doc.giftCounters[key], 0)) {
        doc.giftCounters[key] = n;
        counters += 1;
      }
    }
  }

  const c = state();
  c.lastSync = { at: Date.now(), from: base, added, updated, replaced, counters: hasCounters ? counters : null };
  db.save();
  ws.invalidate('shop', { action: 'synced' });
  return c.lastSync;
}

// ---------------------------------------------------------------------------
// Upgrade
//
// Stake gifts on one more expensive prize. The chance is the share of its price
// the stake covers, times the RTP; a win mints that prize, a loss burns the stake.
// ---------------------------------------------------------------------------

const UPGRADE_MIN_CHANCE = 0.01;
const UPGRADE_MAX_CHANCE = 0.9;

function upgradeChance(stakeValue, targetPrice) {
  return Math.floor((rtpFor('upgrade') * stakeValue / targetPrice) * 10000) / 10000;
}

async function playUpgrade(user, body) {
  const target = state().prizes.find((p) => p.id === String(body.prizeId || ''));
  if (!target || !isAvailable(target)) throw new CasinoError('Этот подарок сейчас недоступен');
  const price = prizeInfo(target).price;

  const stake = pickStake(user, body);
  if (price <= stake.bet) throw new CasinoError('Выберите подарок дороже вашей ставки');
  const chance = upgradeChance(stake.bet, price);
  if (chance > UPGRADE_MAX_CHANCE) throw new CasinoError('Шанс больше 90% — выберите подарок подороже');
  if (chance < UPGRADE_MIN_CHANCE) throw new CasinoError('Шанс меньше 1% — добавьте подарков в ставку');

  const taken = consumeStake(user, stake);
  const roll = rand();
  const win = roll < chance;
  let result = { value: 0, gifts: [], paid: 0, change: 0 };
  if (win) {
    try {
      const gift = await obtainGift(user, target, 'upgrade');
      result = { value: price, gifts: [gift], paid: gift.price, change: 0 };
    } catch (e) {
      returnStake(user, stake);
      throw e;
    }
  }
  record(user, 'upgrade', taken, win ? floor2(price / stake.bet) : 0, result,
    { chance, roll, prizeId: target.id });
  db.save();
  return { win, chance, roll, target: prizeView(target), ...result };
}

// ---------------------------------------------------------------------------
// Cases
//
// A case costs stars and drops one prize from its list, each with a weight the
// administrator sets. Only prizes that can still be issued take part in a
// roll, and the chances shown to players are computed over those.
// ---------------------------------------------------------------------------

const MAX_CASE_OPEN = 5;
const MAX_CASE_IMAGE = 2 * 1024 * 1024;
const CASE_IMAGE_PATH_RE = /^\/(assets\/cases|uploads\/public)\/[A-Za-z0-9._/-]{1,200}\.(png|webp)$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// A case picture: a PNG/WebP (with transparency) uploaded as a data: URI and
// written to /uploads/public, or one of the stock pictures in /assets/cases.
function caseImage(value) {
  if (value == null || value === '') return null;
  const v = String(value).trim();
  if (CASE_IMAGE_PATH_RE.test(v) && !v.includes('..')) return v;
  const parsed = media.parseDataUri(v);
  if (!parsed || (parsed.mime !== 'image/png' && parsed.mime !== 'image/webp')) {
    throw new CasinoError('Картинка кейса должна быть PNG или WebP');
  }
  if (parsed.buffer.length > MAX_CASE_IMAGE) throw new CasinoError('Картинка кейса больше 2 МБ');
  const isPng = parsed.buffer.subarray(0, 8).equals(PNG_SIGNATURE);
  const isWebp = parsed.buffer.subarray(0, 4).toString('latin1') === 'RIFF' && parsed.buffer.subarray(8, 12).toString('latin1') === 'WEBP';
  if (parsed.mime === 'image/png' ? !isPng : !isWebp) throw new CasinoError('Файл картинки повреждён');
  const url = media.externalizeDataUri(v);
  if (!CASE_IMAGE_PATH_RE.test(url)) throw new CasinoError('Не удалось сохранить картинку кейса', 500);
  return url;
}

function caseItems(cs) {
  const prizes = state().prizes;
  return (cs.items || [])
    .map((it) => ({ ...it, prize: prizes.find((p) => p.id === it.prizeId) || null }))
    .filter((it) => it.prize && helpers.toInt(it.weight, 0) > 0);
}

function caseView(cs, { admin = false } = {}) {
  const items = caseItems(cs);
  const live = items.filter((it) => isAvailable(it.prize));
  const pool = admin ? items : live;
  const total = pool.reduce((sum, it) => sum + helpers.toInt(it.weight, 0), 0) || 1;
  const view = pool.map((it) => {
    const pv = prizeView(it.prize);
    return { prizeId: it.prizeId, weight: helpers.toInt(it.weight, 0),
      chance: Math.round((helpers.toInt(it.weight, 0) / total) * 10000) / 100,
      available: isAvailable(it.prize), prize: pv };
  }).sort((a, b) => b.prize.price - a.prize.price);
  const liveTotal = live.reduce((sum, it) => sum + helpers.toInt(it.weight, 0), 0);
  const ev = liveTotal ? live.reduce((sum, it) => sum + prizeInfo(it.prize).price * helpers.toInt(it.weight, 0), 0) / liveTotal : 0;
  const cover = cs.coverPrizeId && state().prizes.find((p) => p.id === cs.coverPrizeId);
  return {
    id: cs.id,
    name: cs.name,
    price: cs.price,
    enabled: cs.enabled !== false,
    cover: cover ? prizeView(cover) : (view[0] ? view[0].prize : null),
    coverPrizeId: cs.coverPrizeId || null,
    image: cs.image || null,
    items: view,
    openable: live.length > 0,
    ...(admin ? { expectedValue: Math.round(ev), rtp: cs.price ? Math.round((ev / cs.price) * 1000) / 10 : 0 } : {}),
  };
}

function listCases({ admin = false } = {}) {
  return state().cases
    .filter((cs) => admin || (cs.enabled !== false && caseItems(cs).some((it) => isAvailable(it.prize))))
    .map((cs) => caseView(cs, { admin }))
    .sort((a, b) => a.price - b.price);
}

function upsertCase(input, adminLogin) {
  const c = state();
  const name = String(input.name || '').trim().slice(0, 48);
  const price = helpers.toInt(input.price, 0);
  if (!name) throw new CasinoError('Введите название кейса');
  if (price < 1) throw new CasinoError('Цена кейса должна быть больше нуля');
  const items = (Array.isArray(input.items) ? input.items : [])
    .map((it) => ({ prizeId: String(it.prizeId || ''), weight: helpers.toInt(it.weight, 0) }))
    .filter((it) => it.prizeId && it.weight > 0);
  if (!items.length) throw new CasinoError('Добавьте в кейс хотя бы один подарок');
  for (const it of items) {
    if (!c.prizes.some((p) => p.id === it.prizeId)) throw new CasinoError('В кейсе есть несуществующий приз');
  }
  const coverPrizeId = input.coverPrizeId ? String(input.coverPrizeId) : null;
  const image = caseImage(input.image);

  const existing = input.id ? c.cases.find((x) => x.id === String(input.id)) : null;
  const cs = existing || { id: uid('case'), createdAt: new Date().toISOString() };
  Object.assign(cs, { name, price, items, coverPrizeId, image, enabled: input.enabled !== false,
    updatedBy: helpers.normHandle(adminLogin) });
  if (!existing) c.cases.push(cs);
  db.save();
  return caseView(cs, { admin: true });
}

function toggleCase(id, enabled) {
  const cs = state().cases.find((x) => x.id === String(id));
  if (!cs) throw new CasinoError('Кейс не найден', 404);
  cs.enabled = Boolean(enabled);
  db.save();
}

function removeCase(id) {
  const c = state();
  const before = c.cases.length;
  c.cases = c.cases.filter((x) => x.id !== String(id));
  if (c.cases.length === before) throw new CasinoError('Кейс не найден', 404);
  db.save();
}

function rollCaseItem(cs, exclude) {
  const live = caseItems(cs).filter((it) => isAvailable(it.prize) && !exclude.has(it.prizeId));
  const total = live.reduce((sum, it) => sum + it.weight, 0);
  if (!total) return null;
  let r = crypto.randomInt(total);
  for (const it of live) {
    r -= it.weight;
    if (r < 0) return it;
  }
  return live[live.length - 1];
}

/**
 * Opens a case `count` times for its price in stars (or free, for a promo
 * code). Stars are charged only once every drop has been minted.
 */
async function openCase(user, { caseId, count: rawCount, free = false, source = 'case' }) {
  const c = state();
  if (!c.settings.enabled) throw new CasinoError('Казино временно закрыто');
  const cs = c.cases.find((x) => x.id === String(caseId || ''));
  if (!cs || (!free && cs.enabled === false)) throw new CasinoError('Кейс недоступен', 404);
  const count = Math.min(MAX_CASE_OPEN, Math.max(1, helpers.toInt(rawCount, 1)));
  const cost = free ? 0 : cs.price * count;
  if (balanceOf(user) < cost) throw new CasinoError(`Недостаточно звёзд. Нужно ${cost}`);

  const won = [];
  const failed = new Set();
  while (won.length < count) {
    const it = rollCaseItem(cs, failed);
    if (!it) break;
    try {
      won.push(await obtainGift(user, it.prize, source));
    } catch (e) {
      log.warn(`casino: case ${cs.id} prize ${it.prizeId} could not be minted (${e.message})`);
      failed.add(it.prizeId);
    }
  }
  if (won.length < count) {
    if (!won.length) throw new CasinoError('В кейсе закончились подарки');
  }
  const charged = free ? 0 : cs.price * won.length;
  // Runs under the per-player lock, so the balance checked above still holds.
  user.points = balanceOf(user) - charged;
  const paid = won.reduce((sum, g) => sum + g.price, 0);
  record(user, 'case', { bet: charged, stake: { stars: charged, caseId: cs.id, caseName: cs.name, free } },
    charged ? floor2(paid / charged) : 0, { value: paid, gifts: won, paid, change: 0 }, { count: won.length });
  db.save();
  return { gifts: won, charged, case: caseView(cs) };
}

// ---------------------------------------------------------------------------
// Promo codes
// ---------------------------------------------------------------------------

const normCode = (code) => String(code || '').trim().toUpperCase();

function createPromo(input, adminLogin) {
  const c = state();
  const code = normCode(input.code) || crypto.randomBytes(4).toString('hex').toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw new CasinoError('Код: 3–32 символа, латиница, цифры, - и _');
  if (c.promoCodes.some((p) => p.code === code)) throw new CasinoError('Такой промокод уже есть');

  const prizeId = input.prizeId ? String(input.prizeId) : null;
  const caseId = input.caseId ? String(input.caseId) : null;
  if (prizeId && !c.prizes.some((p) => p.id === prizeId)) throw new CasinoError('Приз не найден');
  if (caseId && !c.cases.some((x) => x.id === caseId)) throw new CasinoError('Кейс не найден');
  if (!prizeId && !caseId) throw new CasinoError('Промокод должен давать подарок или бесплатный кейс');

  const hours = Number(input.expiresInHours);
  const promo = {
    code,
    points: 0,
    prizeId,
    caseId,
    maxUses: Math.max(0, helpers.toInt(input.maxUses, 1)),
    uses: 0,
    usedBy: [],
    active: true,
    expiresAt: Number.isFinite(hours) && hours > 0 ? Date.now() + hours * 3600 * 1000 : null,
    createdBy: helpers.normHandle(adminLogin),
    createdAt: new Date().toISOString(),
  };
  c.promoCodes.push(promo);
  db.save();
  return promo;
}

function setPromoActive(code, active) {
  const promo = state().promoCodes.find((p) => p.code === normCode(code));
  if (!promo) throw new CasinoError('Промокод не найден', 404);
  promo.active = Boolean(active);
  db.save();
  return promo;
}

function deletePromo(code) {
  const c = state();
  const before = c.promoCodes.length;
  c.promoCodes = c.promoCodes.filter((p) => p.code !== normCode(code));
  if (c.promoCodes.length === before) throw new CasinoError('Промокод не найден', 404);
  db.save();
}

async function redeemPromo(user, rawCode) {
  const c = state();
  const promo = c.promoCodes.find((p) => p.code === normCode(rawCode));
  const key = userKey(user);
  if (!promo || !promo.active) throw new CasinoError('Промокод не найден');
  if (promo.expiresAt && promo.expiresAt < Date.now()) throw new CasinoError('Срок действия промокода истёк');
  if (promo.maxUses && promo.uses >= promo.maxUses) throw new CasinoError('Промокод закончился');
  if (promo.usedBy.includes(key)) throw new CasinoError('Вы уже активировали этот промокод');

  // Claimed before the await so a double submit cannot redeem twice.
  promo.usedBy.push(key);
  promo.uses += 1;

  const gifts = [];
  let opened = null;
  try {
    if (promo.prizeId) {
      const prize = c.prizes.find((p) => p.id === promo.prizeId);
      if (!prize || !isAvailable(prize)) throw new CasinoError('Подарок по этому промокоду закончился');
      gifts.push(await obtainGift(user, prize, `promo:${promo.code}`));
    }
    if (promo.caseId) {
      opened = await openCase(user, { caseId: promo.caseId, count: 1, free: true, source: `promo:${promo.code}` });
      gifts.push(...opened.gifts);
    }
  } catch (e) {
    promo.usedBy = promo.usedBy.filter((k) => k !== key);
    promo.uses -= 1;
    throw e;
  }
  db.save();
  return { points: 0, gift: gifts[0] || null, gifts, caseOpened: opened };
}

// ---------------------------------------------------------------------------
// Withdrawals
//
// A player picks a gift from their casino inventory and names the account that
// should receive it. The gift is locked until an administrator approves the
// request — which delivers it to that account's profile exactly like a shop
// gift — or rejects it, which returns it to the inventory.
// ---------------------------------------------------------------------------

function requestWithdrawal(user, { giftUid, username }) {
  const c = state();
  const recipient = helpers.findUserByAnyHandle(username);
  if (!recipient) throw new CasinoError('Пользователь с таким юзернеймом не найден');

  const gift = inventoryOf(user).find((g) => g.uid === String(giftUid));
  if (!gift) throw new CasinoError('Подарок не найден', 404);
  if (gift.status === 'frozen') throw new CasinoError('Подарок заморожен администратором');
  if (gift.status !== 'owned') throw new CasinoError('Этот подарок уже в заявке');

  gift.status = 'withdrawing';
  const req = {
    id: uid('wd'),
    userKey: userKey(user),
    login: helpers.normHandle(user.login),
    username: helpers.normHandle(recipient.login),
    gift: { uid: gift.uid, name: gift.name, type: gift.type, price: gift.price, img: gift.img,
      title: gift.upgrade ? gift.upgrade.title : null },
    status: 'pending',
    createdAt: Date.now(),
  };
  c.withdrawals.push(req);
  logMove('withdraw_request', gift, { from: who(user), to: `@${req.username}` });
  // Taking a gift back to one's own xnight profile needs no review when enabled.
  if (c.settings.instantSelfWithdraw && req.username === req.login) {
    const done = approveWithdrawal(req.id, 'auto');
    return { ...done.req, instant: true, notice: done.notice, recipient: done.recipient, owner: done.owner };
  }
  db.save();
  return req;
}

function withdrawalsOf(user) {
  const key = userKey(user);
  return state().withdrawals.filter((w) => w.userKey === key).slice().reverse();
}

function findRequest(id) {
  const req = state().withdrawals.find((w) => w.id === String(id));
  if (!req) throw new CasinoError('Заявка не найдена', 404);
  if (req.status !== 'pending') throw new CasinoError('Заявка уже обработана');
  return req;
}

function ownerOf(req) {
  return db.get().users.find((u) => userKey(u) === req.userKey) || null;
}

/** Delivers the gift to the recipient's profile and returns the service message. */
function approveWithdrawal(id, adminLogin) {
  const doc = db.get();
  const req = findRequest(id);
  const owner = ownerOf(req);
  const recipient = helpers.findUserByAnyHandle(req.username);
  if (!owner) throw new CasinoError('Владелец заявки удалён');
  if (!recipient) throw new CasinoError('Получатель больше не существует — отклоните заявку');

  const inv = inventoryOf(owner);
  const idx = inv.findIndex((g) => g.uid === req.gift.uid);
  if (idx === -1) throw new CasinoError('Подарка больше нет в инвентаре');
  const gift = inv[idx];
  // This is the one boundary where a casino-only gift becomes a main-site gift.
  attachGiftToShopSupplyForWithdrawal(gift);
  if (gift.original) assertUnique(gift.original, { ignore: gift });
  else if (gift.upgrade) assertUnique({ id: `new:${gift.uid}`, itemId: gift.itemId, upgrade: gift.upgrade }, { ignore: gift });
  inv.splice(idx, 1);

  const now = new Date();
  // A deposited gift goes back as the very record it came from, keeping its id,
  // number and attributes; a won gift becomes a regular record of its shop item.
  const record = gift.original ? {
    ...gift.original,
    senderLogin: owner.login,
    senderName: owner.name || owner.login,
    senderAvatar: owner.avatarImg || '',
    transferredAt: now.toISOString(),
    timestamp: now.getTime(),
  } : {
    id: `gift_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    itemId: gift.itemId || `casino_${gift.giftKey}`,
    senderLogin: owner.login,
    senderName: owner.name || owner.login,
    senderAvatar: owner.avatarImg || '',
    comment: '',
    img: gift.img,
    tgs: gift.tgs,
    jsonUrl: gift.jsonUrl,
    name: gift.name,
    price: gift.price,
    createdAt: now.toISOString(),
    timestamp: now.getTime(),
    source: 'casino',
  };
  if (gift.upgrade && !gift.original) {
    record.upgrade = gift.upgrade;
    record.isUnique = true;
  }
  // The casino value travels with the gift: bringing it back in cannot revalue it.
  record.casinoValue = gift.price;
  logMove('withdraw', gift, { from: who(owner), to: `@${helpers.normHandle(recipient.login)} (xnight)`, by: adminLogin });
  if (!Array.isArray(recipient.receivedGifts)) recipient.receivedGifts = [];
  if (!Array.isArray(recipient.inventory)) recipient.inventory = [];
  recipient.receivedGifts.push(record);
  recipient.inventory.push(record.itemId);

  const u = gift.upgrade;
  const notice = {
    id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    sender: helpers.normHandle(owner.login),
    receiver: helpers.normHandle(recipient.login),
    system: true,
    kind: u ? 'gift_upgraded' : 'gift_received',
    gift: u ? {
      giftId: record.id, itemId: record.itemId, title: u.title, slug: u.slug, number: u.number,
      img: u.img, tgs: u.tgs, jsonUrl: u.jsonUrl, model: u.model, backdrop: u.backdrop,
      pattern: u.pattern, comment: '', senderLogin: owner.login, senderName: record.senderName,
    } : {
      giftId: record.id, itemId: record.itemId, name: record.name, price: record.price,
      img: record.img, tgs: record.tgs, jsonUrl: record.jsonUrl, comment: '',
      senderLogin: owner.login, senderName: record.senderName,
    },
    createdAt: record.createdAt,
    read: false,
  };
  doc.directMessages.push(notice);

  req.status = 'approved';
  req.processedBy = helpers.normHandle(adminLogin);
  req.processedAt = Date.now();
  db.save();
  return { req, owner, recipient, notice };
}

function rejectWithdrawal(id, adminLogin, reason) {
  const req = findRequest(id);
  const owner = ownerOf(req);
  if (owner) {
    const gift = inventoryOf(owner).find((g) => g.uid === req.gift.uid);
    if (gift) gift.status = 'owned';
  }
  req.status = 'rejected';
  if (owner) {
    const g = inventoryOf(owner).find((x) => x.uid === req.gift.uid);
    if (g) logMove('withdraw_rejected', g, { to: who(owner), by: adminLogin });
  }
  req.reason = String(reason || '').trim().slice(0, 300) || null;
  req.processedBy = helpers.normHandle(adminLogin);
  req.processedAt = Date.now();
  db.save();
  return req;
}

// ---------------------------------------------------------------------------
// Administration helpers
// ---------------------------------------------------------------------------

function adjustBalance(target, delta) {
  const d = helpers.toInt(delta, 0);
  if (!d) throw new CasinoError('Укажите сумму');
  target.points = Math.max(0, balanceOf(target) + d);
  db.save();
  return target.points;
}

async function grantPrize(target, prizeId, adminLogin) {
  const prize = state().prizes.find((p) => p.id === String(prizeId));
  if (!prize) throw new CasinoError('Приз не найден', 404);
  const gift = await obtainGift(target, prize, `admin:${helpers.normHandle(adminLogin)}`);
  db.save();
  return gift;
}

function userSummary(user) {
  const key = userKey(user);
  const bets = state().ledger.filter((e) => e.userKey === key);
  return {
    id: user.id,
    login: user.login,
    name: user.name || user.login,
    avatar: user.avatarImg || null,
    role: user.role || null,
    points: balanceOf(user),
    isBanned: Boolean(user.isBanned),
    gifts: inventoryOf(user).length,
    bets: bets.length,
    wagered: bets.reduce((s, e) => s + e.bet, 0),
    returned: bets.reduce((s, e) => s + e.value, 0),
  };
}

function updateSettings(input) {
  const s = state().settings;
  if (input.minBet != null) s.minBet = Math.max(1, helpers.toInt(input.minBet, s.minBet));
  if (input.maxBet != null) s.maxBet = Math.max(s.minBet, helpers.toInt(input.maxBet, s.maxBet));
  if (input.enabled != null) s.enabled = Boolean(input.enabled);
  if (input.depositsEnabled != null) s.depositsEnabled = Boolean(input.depositsEnabled);
  if (input.instantSelfWithdraw != null) s.instantSelfWithdraw = Boolean(input.instantSelfWithdraw);
  if (input.maintenance != null) {
    const on = Boolean(input.maintenance);
    if (on && !s.maintenance) s.maintenanceSince = Date.now();
    s.maintenance = on;
  }
  if (input.rtp && typeof input.rtp === 'object') {
    for (const game of Object.keys(DEFAULT_RTP)) {
      if (input.rtp[game] == null || input.rtp[game] === '') continue;
      let v = Number(input.rtp[game]);
      if (v > 1) v /= 100; // accepts 92 or 0.92
      if (!Number.isFinite(v) || v < 0.5 || v > 0.99) throw new CasinoError('Отдача игры — от 50 до 99 %');
      s.rtp[game] = Math.round(v * 1000) / 1000;
    }
  }
  if (input.sellEnabled != null) s.sellEnabled = Boolean(input.sellEnabled);
  if (input.sellRate != null && input.sellRate !== '') {
    let v = Number(input.sellRate);
    if (v > 1) v /= 100; // accepts 80 or 0.8
    if (!Number.isFinite(v) || v < 0 || v > 1) throw new CasinoError('Курс продажи — от 0 до 100 %');
    s.sellRate = Math.round(v * 1000) / 1000;
  }
  if (input.minMines != null) {
    const n = helpers.toInt(input.minMines, s.minMines);
    if (n < 1 || n > 24) throw new CasinoError('Минимум мин — от 1 до 24');
    s.minMines = n;
  }
  if (input.maintenanceMessage != null) {
    s.maintenanceMessage = String(input.maintenanceMessage).trim().slice(0, 300) || DEFAULT_SETTINGS.maintenanceMessage;
  }
  db.save();
  return s;
}

// ---------------------------------------------------------------------------
// Admin: bank, anti-dupe actions, values
// ---------------------------------------------------------------------------

function findCasinoGift(uidValue) {
  const c = state();
  for (const [key, list] of Object.entries(c.inventory)) {
    const g = (list || []).find((x) => x.uid === String(uidValue));
    if (g) return { gift: g, list, userKey: key };
  }
  const g = c.pool.find((x) => x.uid === String(uidValue));
  return g ? { gift: g, list: c.pool, userKey: null } : null;
}

function freezeGift(uidValue, frozen, adminLogin) {
  const found = findCasinoGift(uidValue);
  if (!found || found.list === state().pool) throw new CasinoError('Подарок не найден у игроков', 404);
  const g = found.gift;
  if (frozen) {
    if (g.status === 'withdrawing') throw new CasinoError('Подарок в заявке на вывод — сначала отклоните её');
    g.status = 'frozen';
  } else if (g.status === 'frozen') g.status = 'owned';
  logMove(frozen ? 'freeze' : 'unfreeze', g, { by: adminLogin });
  db.save();
  return g;
}

/** Deletes a casino copy (a player's or the bank's) — for resolving dupes. */
function removeCasinoGift(uidValue, adminLogin) {
  const found = findCasinoGift(uidValue);
  if (!found) throw new CasinoError('Подарок не найден', 404);
  if (found.gift.status === 'withdrawing') throw new CasinoError('Подарок в заявке на вывод — сначала отклоните её');
  found.list.splice(found.list.indexOf(found.gift), 1);
  logMove('admin_remove', found.gift, { by: adminLogin, note: found.userKey ? 'у игрока' : 'из банка' });
  db.save();
  return found.gift;
}

/** Deletes a profile copy — for resolving dupes. */
function removeProfileGift(login, giftId, adminLogin) {
  const user = helpers.findUserByAnyHandle(login);
  if (!user) throw new CasinoError('Пользователь не найден', 404);
  const list = Array.isArray(user.receivedGifts) ? user.receivedGifts : [];
  const idx = list.findIndex((g) => String(g.id) === String(giftId));
  if (idx === -1) throw new CasinoError('Подарок не найден в профиле', 404);
  const [rec] = list.splice(idx, 1);
  if (Array.isArray(user.inventory)) {
    const i = user.inventory.indexOf(rec.itemId);
    if (i !== -1) user.inventory.splice(i, 1);
  }
  logMove('admin_remove', rec, { from: `${who(user)} (xnight)`, by: adminLogin });
  helpers.pruneGiftRefs(user);
  db.save();
  return { user, rec };
}

function setCasinoGiftPrice(uidValue, price, adminLogin) {
  const found = findCasinoGift(uidValue);
  if (!found) throw new CasinoError('Подарок не найден', 404);
  const p = helpers.toInt(price, 0);
  if (p < 1) throw new CasinoError('Цена должна быть больше нуля');
  found.gift.price = p;
  if (found.gift.original) found.gift.original.casinoValue = p;
  logMove('reprice', found.gift, { by: adminLogin, note: `${p}` });
  db.save();
  return found.gift;
}

/** Fixes the casino value of a profile gift (null clears it). */
function setValueOverride(giftId, value) {
  const c = state();
  const v = helpers.toInt(value, 0);
  if (v > 0) c.valueOverrides[String(giftId)] = v;
  else delete c.valueOverrides[String(giftId)];
  db.save();
  return v > 0 ? v : null;
}

function bankView() {
  return [];
}

function movesView({ q = '', limit = 300 } = {}) {
  const needle = String(q || '').trim().toLowerCase().replace(/^@/, '');
  const list = state().moves;
  const out = [];
  for (let i = list.length - 1; i >= 0 && out.length < limit; i -= 1) {
    const m = list[i];
    if (needle && ![m.from, m.to, m.by, m.name, m.giftId, m.uid, m.itemId]
      .some((x) => x && String(x).toLowerCase().includes(needle))) continue;
    out.push(m);
  }
  return out;
}

/** Clears casino statistics: all-time records, totals and the live feed/ledger.
 *  Balances, inventories, prizes and cases are left untouched. */
function resetStats() {
  const c = state();
  c.records = {};
  c.totals = { wagered: 0, returned: 0, bets: 0, byGame: {}, sold: 0 };
  c.ledger = [];
  c.feed = [];
  db.save();
  return { ok: true };
}

module.exports = {
  resetStats,
  liveView,
  withUserLock,
  pickStake,
  consumeStake,
  returnStake,
  record,
  floor2,
  logMove,
  who,
  giftSummary,
  CasinoError,
  RTP,
  rtpFor,
  plinkoTables,
  PLINKO_TABLES,
  PLINKO_ROWS,
  CRASH_K,
  PRIZE_TYPES,
  state,
  userKey,
  inventoryOf,
  listPrizes,
  upsertPrize,
  removePrize,
  togglePrize,
  prizeView,
  historyOf,
  playDice,
  playPlinko,
  playSlots,
  collectSlots,
  slotsView,
  startMines,
  revealMine,
  cashoutMines,
  startCrash,
  crashState,
  settleStale,
  currentGameView,
  playUpgrade,
  upgradeChance,
  listCases,
  upsertCase,
  toggleCase,
  removeCase,
  openCase,
  profileGifts,
  numbersHeld,
  freezeGift,
  removeCasinoGift,
  removeProfileGift,
  setCasinoGiftPrice,
  setValueOverride,
  bankView,
  migrateDetachedCasinoInventory,
  movesView,
  giftValue,
  profileGiftsOf: profileGifts,
  depositGifts,
  sellGifts,
  importAllPrizes,
  findDuplicates,
  allGiftLocations,
  shopCatalogue,
  updateShopItems,
  importAllGifts,
  catalogExport,
  syncCatalog,
  createPromo,
  setPromoActive,
  deletePromo,
  redeemPromo,
  requestWithdrawal,
  withdrawalsOf,
  approveWithdrawal,
  rejectWithdrawal,
  adjustBalance,
  grantPrize,
  userSummary,
  updateSettings,
  // Exposed for tests.
  minesMult,
  crashPoint,
  prizeFor,
  payout,
};
