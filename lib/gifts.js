'use strict';

/**
 * Collectible gift upgrades.
 *
 * Modelled on Telegram's star-gift upgrade: a plain gift is turned into a
 * unique collectible by rolling three independent attributes —
 *
 *   model     the artwork variant
 *   backdrop  a two-colour radial gradient plus a pattern tint
 *   pattern   the symbol tiled across the backdrop
 *
 * The attribute tables come from api.changes.tg, which mirrors the real
 * Telegram tables per gift, including each attribute's rarity in permille (‰).
 * When that API is unreachable, or the gift is not one Telegram knows about,
 * the built-in tables below are used instead so an upgrade never fails for a
 * reason outside the user's control.
 *
 * Rolls are weighted by rarity, and every upgraded gift receives a sequential
 * number within its collection.
 *
 * Attribute data: thanks to @GiftChanges for the api.changes.tg API.
 */

const crypto = require('crypto');

const db = require('./db');
const helpers = require('./helpers');
const giftsApi = require('./giftsApi');

// Cost in points to upgrade one gift.
const UPGRADE_PRICE = 250;

// How many candidate frames the client spins through before landing.
const PREVIEW_SAMPLE_SIZE = 12;

// ---------------------------------------------------------------------------
// Fallback attribute tables
//
// Used only when api.changes.tg cannot be reached or does not know the gift.
// rarity is permille: 1000 = every gift, 5 = one in two hundred.
// ---------------------------------------------------------------------------
const MODELS = [
  { name: 'Классика', rarity: 200, hue: 210 },
  { name: 'Серебро', rarity: 150, hue: 220 },
  { name: 'Золото', rarity: 120, hue: 45 },
  { name: 'Изумруд', rarity: 100, hue: 150 },
  { name: 'Сапфир', rarity: 90, hue: 225 },
  { name: 'Рубин', rarity: 80, hue: 350 },
  { name: 'Аметист', rarity: 70, hue: 280 },
  { name: 'Неон', rarity: 55, hue: 190 },
  { name: 'Закат', rarity: 45, hue: 20 },
  { name: 'Полярный', rarity: 35, hue: 175 },
  { name: 'Обсидиан', rarity: 25, hue: 260 },
  { name: 'Титан', rarity: 15, hue: 200 },
  { name: 'Платина', rarity: 10, hue: 205 },
  { name: 'Призма', rarity: 5, hue: 300 },
];

const BACKDROPS = [
  { name: 'Ночной синий', rarity: 180, center: '#1d4ed8', edge: '#0b1e4d', pattern: '#7aa2ff', text: '#ffffff' },
  { name: 'Стальной', rarity: 150, center: '#475569', edge: '#1e293b', pattern: '#cbd5e1', text: '#ffffff' },
  { name: 'Изумрудный', rarity: 130, center: '#059669', edge: '#064e3b', pattern: '#6ee7b7', text: '#ffffff' },
  { name: 'Пурпурный', rarity: 110, center: '#7c3aed', edge: '#3b0764', pattern: '#c4b5fd', text: '#ffffff' },
  { name: 'Малиновый', rarity: 95, center: '#db2777', edge: '#500724', pattern: '#f9a8d4', text: '#ffffff' },
  { name: 'Янтарный', rarity: 85, center: '#d97706', edge: '#451a03', pattern: '#fcd34d', text: '#ffffff' },
  { name: 'Морской', rarity: 70, center: '#0891b2', edge: '#083344', pattern: '#67e8f9', text: '#ffffff' },
  { name: 'Гранатовый', rarity: 55, center: '#b91c1c', edge: '#450a0a', pattern: '#fca5a5', text: '#ffffff' },
  { name: 'Мятный', rarity: 45, center: '#14b8a6', edge: '#042f2e', pattern: '#99f6e4', text: '#ffffff' },
  { name: 'Индиго', rarity: 35, center: '#4338ca', edge: '#1e1b4b', pattern: '#a5b4fc', text: '#ffffff' },
  { name: 'Графит', rarity: 25, center: '#27272a', edge: '#09090b', pattern: '#a1a1aa', text: '#ffffff' },
  { name: 'Розовое золото', rarity: 15, center: '#f43f5e', edge: '#4c0519', pattern: '#fecdd3', text: '#ffffff' },
  { name: 'Аврора', rarity: 5, center: '#22d3ee', edge: '#4c1d95', pattern: '#f0abfc', text: '#ffffff' },
];

const PATTERNS = [
  { name: 'Звёзды', rarity: 190, symbol: 'star' },
  { name: 'Ромбы', rarity: 160, symbol: 'diamond' },
  { name: 'Сердца', rarity: 140, symbol: 'heart' },
  { name: 'Кольца', rarity: 120, symbol: 'ring' },
  { name: 'Искры', rarity: 100, symbol: 'spark' },
  { name: 'Волны', rarity: 85, symbol: 'wave' },
  { name: 'Соты', rarity: 70, symbol: 'hex' },
  { name: 'Молнии', rarity: 55, symbol: 'bolt' },
  { name: 'Клевер', rarity: 40, symbol: 'clover' },
  { name: 'Кристаллы', rarity: 25, symbol: 'crystal' },
  { name: 'Короны', rarity: 10, symbol: 'crown' },
  { name: 'Фениксы', rarity: 5, symbol: 'phoenix' },
];

/** Rarity in permille -> a human label the UI can colour-code. */
function rarityTier(rarity) {
  if (rarity <= 10) return 'legendary';
  if (rarity <= 40) return 'epic';
  if (rarity <= 90) return 'rare';
  return 'common';
}

/**
 * Brings a built-in table into the same shape as the api.changes.tg tables, so
 * the roll and the client do not need to care which source was used.
 */
function decorate(list, kind) {
  return list.map((item, index) => {
    const base = {
      name: item.name,
      id: `${kind}_${index}`,
      kind,
      rarity: item.rarity,
      tier: rarityTier(item.rarity),
      // Permille -> percent, as Telegram displays it.
      rarityPercent: Math.round((item.rarity / 10) * 100) / 100,
    };

    if (kind === 'backdrop') {
      return {
        ...base,
        centerColor: item.center,
        edgeColor: item.edge,
        patternColor: item.pattern,
        textColor: item.text,
      };
    }

    if (kind === 'pattern') {
      // The built-in patterns are vector shapes the client draws itself; the
      // remote tables supply a sticker URL instead.
      return { ...base, symbol: item.symbol };
    }

    if (kind === 'model') {
      return { ...base, hue: item.hue };
    }

    return base;
  });
}

const MODEL_LIST = decorate(MODELS, 'model');
const BACKDROP_LIST = decorate(BACKDROPS, 'backdrop');
const PATTERN_LIST = decorate(PATTERNS, 'pattern');

// ---------------------------------------------------------------------------
// Weighted selection
// ---------------------------------------------------------------------------

/** Picks one entry, weighted by rarity, using a CSPRNG. */
function weightedPick(list) {
  const total = list.reduce((sum, item) => sum + item.rarity, 0);
  // randomInt is exclusive of the upper bound, hence total (not total - 1).
  let roll = crypto.randomInt(total);
  for (const item of list) {
    roll -= item.rarity;
    if (roll < 0) return item;
  }
  return list[list.length - 1];
}

/**
 * Sample attributes for the spin animation.
 *
 * Telegram returns `sample_attributes` from getStarGiftUpgradePreview and the
 * client spins through them; the winning attribute is only known after the
 * upgrade call, so the reel must be populated from this sample first.
 *
 * When a gift is given, its real tables are fetched from api.changes.tg so the
 * reel shows the actual models for that gift.
 *
 * @param {object|null} shopItem catalogue entry the upgrade applies to
 */
async function upgradePreview(shopItem) {
  const tables = await resolveTables(shopItem);

  return {
    price: UPGRADE_PRICE,
    gift: tables.gift || null,
    source: tables.source,
    models: tables.models,
    backdrops: tables.backdrops,
    patterns: tables.patterns,
    // A shuffled slice keeps the reel from looking identical every time.
    sample: shuffle(tables.models).slice(0, PREVIEW_SAMPLE_SIZE),
  };
}

/**
 * Attribute tables for a catalogue entry.
 *
 * Falls back to the built-in tables when the gift is unknown to the upstream
 * API or the request fails, so upgrading never depends on a third party being
 * reachable.
 */
async function resolveTables(shopItem) {
  const giftName = giftsApi.resolveGiftName(shopItem);

  if (giftName) {
    const remote = await giftsApi.getAttributeTables(giftName);
    if (remote) return remote;
  }

  return {
    gift: giftName,
    source: 'builtin',
    models: MODEL_LIST,
    backdrops: BACKDROP_LIST,
    patterns: PATTERN_LIST,
  };
}

function shuffle(list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// ---------------------------------------------------------------------------
// Collection numbering
// ---------------------------------------------------------------------------

/**
 * Next sequential number for a gift type.
 *
 * Telegram numbers collectibles per gift ("Plush Pepe #1423"), so the counter
 * is keyed by itemId and persisted alongside the shop catalogue.
 */
function nextCollectibleNumber(doc, itemId) {
  if (!doc.giftCounters || typeof doc.giftCounters !== 'object') {
    doc.giftCounters = {};
  }
  // Numbers an admin issued by hand are taken out of the sequence: skip any
  // number some copy of this collection already carries.
  const taken = takenCollectibleNumbers(doc, itemId);
  let next = Number(doc.giftCounters[itemId] || 0) + 1;
  while (taken.has(next)) next += 1;
  doc.giftCounters[itemId] = next;
  return next;
}

/** Every number of one collection that exists on the main xnight site. */
function takenCollectibleNumbers(doc, itemId) {
  const target = String(itemId);
  const numbers = new Set();
  const add = (g) => {
    const n = g && g.upgrade && Number(g.upgrade.number);
    if (g && String(g.itemId) === target && Number.isSafeInteger(n) && n > 0) numbers.add(n);
  };
  // Casino inventory is deliberately excluded. Casino-only gifts receive a
  // real main-site number only when they are withdrawn to a profile.
  for (const u of doc.users || []) (Array.isArray(u.receivedGifts) ? u.receivedGifts : []).forEach(add);
  return numbers;
}

/** Human-readable identifier, e.g. `original-gift-5170-1423`. */
function buildSlug(itemName, number) {
  const base = String(itemName || 'gift')
    .toLowerCase()
    .replace(/[^a-z0-9а-я]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'gift';
  return `${base}-${number}`;
}

// ---------------------------------------------------------------------------
// Upgrade
// ---------------------------------------------------------------------------

/**
 * Rolls a collectible for one owned gift and writes it back to the record.
 *
 * The attribute tables are the real ones for this gift when api.changes.tg has
 * them; the roll itself always happens here, server-side.
 *
 * @param {object} owner    the user document holding the gift
 * @param {object} giftRec  entry from `owner.receivedGifts`
 * @param {object} shopItem catalogue entry, for artwork and naming
 * @returns {object} the upgrade descriptor, also stored on the gift record
 */
async function upgradeGift(owner, giftRec, shopItem) {
  const doc = db.get();
  const tables = await resolveTables(shopItem);

  const model = weightedPick(tables.models);
  const backdrop = weightedPick(tables.backdrops);
  const pattern = weightedPick(tables.patterns);

  const number = nextCollectibleNumber(doc, giftRec.itemId);
  const name = (shopItem && shopItem.name) || giftRec.name || 'Подарок';

  const upgrade = {
    isUnique: true,
    number,
    slug: buildSlug(name, number),
    // Telegram titles a collectible by its gift and number, and the model name
    // is what distinguishes one copy from another.
    title: `${name} #${number}`,
    attributeSource: tables.source,
    model: {
      name: model.name,
      id: model.id,
      tier: model.tier,
      rarityPercent: model.rarityPercent,
      hue: model.hue,
    },
    backdrop: {
      name: backdrop.name,
      id: backdrop.id,
      tier: backdrop.tier,
      rarityPercent: backdrop.rarityPercent,
      centerColor: backdrop.centerColor,
      edgeColor: backdrop.edgeColor,
      patternColor: backdrop.patternColor,
      textColor: backdrop.textColor,
    },
    pattern: {
      name: pattern.name,
      id: pattern.id,
      tier: pattern.tier,
      rarityPercent: pattern.rarityPercent,
      // Built-in patterns are vector shapes; remote ones are sticker images.
      symbol: pattern.symbol || null,
      symbolUrl: pattern.symbolUrl || null,
    },
    // A collectible shows its rolled model, falling back to the catalogue
    // artwork when the tables came from the built-in set.
    img: model.img || (shopItem && shopItem.img) || giftRec.img || null,
    tgs: model.tgs || (shopItem && shopItem.tgs) || giftRec.tgs || null,
    jsonUrl: model.jsonUrl || (shopItem && shopItem.jsonUrl) || giftRec.jsonUrl || null,
    upgradedAt: new Date().toISOString(),
    upgradedBy: helpers.normHandle(owner.login),
  };

  giftRec.upgrade = upgrade;
  giftRec.isUnique = true;

  return upgrade;
}

/** Finds an owned gift record by its id. */
function findOwnedGift(user, giftId) {
  if (!user || !Array.isArray(user.receivedGifts)) return null;
  return user.receivedGifts.find((g) => String(g.id) === String(giftId)) || null;
}

/** Determines the upgrade price for a gift item. */
function getUpgradePrice(shopItem) {
  if (shopItem && shopItem.upgradePrice != null && Number(shopItem.upgradePrice) > 0) {
    return helpers.toInt(shopItem.upgradePrice, UPGRADE_PRICE);
  }
  return UPGRADE_PRICE;
}

/**
 * Checks whether a given gift record can be upgraded.
 *
 * Non-upgradable gifts (e.g. cosmetics, titles, or items without models)
 * cannot be upgraded.
 */
async function isGiftUpgradable(shopItem, giftRec) {
  if (!giftRec) return false;
  if (giftRec.upgrade) return false; // Already upgraded
  if (giftRec.upgradable === false) return false;

  if (shopItem) {
    const cat = String(shopItem.category || '').toLowerCase();
    if (cat === 'cosmetic' || cat === 'badge' || cat === 'title') return false;
    if (shopItem.upgradable === false) return false;
    if (shopItem.isNft || cat === 'nft_gift' || shopItem.upgradable === true) return true;
  }

  const tables = await resolveTables(shopItem || { name: giftRec.name });
  // Custom non-NFT items or unknown items that fell back to builtin tables are not upgradable
  return Boolean(tables && tables.models && tables.models.length > 0 && tables.source !== 'builtin');
}

module.exports = {
  UPGRADE_PRICE,
  MODEL_LIST,
  BACKDROP_LIST,
  PATTERN_LIST,
  rarityTier,
  weightedPick,
  upgradePreview,
  resolveTables,
  upgradeGift,
  findOwnedGift,
  getUpgradePrice,
  isGiftUpgradable,
  buildSlug,
  nextCollectibleNumber,
  takenCollectibleNumbers,
};
