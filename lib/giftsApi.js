'use strict';

/**
 * Client for api.changes.tg — the real Telegram collectible attribute tables.
 *
 * Instead of inventing model/backdrop/pattern names, upgrades draw from the
 * actual per-gift tables Telegram uses. For one gift the API exposes:
 *
 *   GET /models/:gift?sorted    [{ name, rarityPermille }]
 *   GET /backdrops/:gift?sorted [{ name, hex: { centerColor, edgeColor, ... },
 *                                 rarityPermille }]
 *   GET /symbols/:gift?sorted   [{ name, rarityPermille }]
 *
 * Each table's rarityPermille sums to 1000, so the values can be used directly
 * as selection weights.
 *
 * Responses are cached in memory: the tables change only when Telegram releases
 * a gift, and an upgrade must not wait on a third-party round-trip. When the
 * API is unreachable or the gift is unknown, callers fall back to the built-in
 * tables in gifts.js, so an upgrade never fails because of a network problem.
 */

const log = require('./log');

const BASE = 'https://api.changes.tg';
const CDN = 'https://cdn.changes.tg';

// Attribute tables are static in practice; refresh a few times a day.
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

// A gift the API does not know is re-checked far sooner, in case it is new.
const NEGATIVE_TTL_MS = 10 * 60 * 1000;

// The upgrade request is user-facing, so a slow API must not hang it.
const REQUEST_TIMEOUT_MS = 6000;

// name -> { expires, value }  (value === null means "known missing")
const cache = new Map();

// Concurrent callers for the same gift share one request.
const inFlight = new Map();

/**
 * Tier labels for a whole table, assigned by rank rather than absolute value.
 *
 * Real Telegram tables are narrow — Plush Pepe's models all sit between 10‰ and
 * 30‰ — so absolute thresholds would paint an entire gift one colour. Banding by
 * position within its own table keeps "rarest here" meaningful for every gift,
 * which is what a player actually compares against.
 *
 * Ties share a tier: two models at the same permille are equally rare and must
 * not be coloured differently.
 */
function assignTiers(entries) {
  if (!entries.length) return entries;

  // Distinct rarities, rarest first.
  const levels = [...new Set(entries.map((e) => e.rarity))].sort((a, b) => a - b);

  // Cumulative share of the table at or below each rarity level, so the bands
  // follow how many items are that rare, not how many distinct values exist.
  const total = entries.length;
  const tierByLevel = new Map();
  let seen = 0;

  for (const rarity of levels) {
    const countAtLevel = entries.filter((e) => e.rarity === rarity).length;
    // Position of this level's midpoint within the table.
    const share = (seen + countAtLevel / 2) / total;
    seen += countAtLevel;

    let tier;
    if (share <= 0.05) tier = 'legendary';
    else if (share <= 0.2) tier = 'epic';
    else if (share <= 0.5) tier = 'rare';
    else tier = 'common';

    tierByLevel.set(rarity, tier);
  }

  // A single-rarity table (every attribute equally likely) has no ladder to
  // show, so nothing is highlighted.
  if (levels.length === 1) {
    return entries.map((e) => ({ ...e, tier: 'common' }));
  }

  return entries.map((e) => ({ ...e, tier: tierByLevel.get(e.rarity) || 'common' }));
}

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';
}

async function getJson(path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(BASE + path, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (res.status === 404) return { missing: true };
    if (!res.ok) throw new Error(`http ${res.status}`);
    return { data: await res.json() };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Normalises one API list into the shape the rest of the app uses.
 *
 * `rarity` is kept in permille so the weighted roll can use it as a weight, and
 * `rarityPercent` is precomputed for display.
 */
function normalise(list, kind, giftName) {
  if (!Array.isArray(list)) return [];

  const entries = list
    .filter((entry) => entry && entry.name)
    .map((entry, index) => {
      const permille = Number(entry.rarityPermille) || 1;
      const slug = slugify(entry.name);
      const base = {
        name: String(entry.name),
        id: `${kind}_${slug}_${index}`,
        kind,
        rarity: permille,
        rarityPercent: Math.round((permille / 10) * 100) / 100,
      };

      if (kind === 'backdrop') {
        const hex = entry.hex || {};
        return {
          ...base,
          centerColor: hex.centerColor || '#1d4ed8',
          edgeColor: hex.edgeColor || '#0b1e4d',
          patternColor: hex.patternColor || '#7aa2ff',
          textColor: hex.textColor || '#ffffff',
        };
      }

      if (kind === 'pattern') {
        // The pattern is a real Telegram sticker, so the client tiles the PNG
        // rather than approximating it with a vector shape.
        return {
          ...base,
          symbolUrl: `${BASE}/symbol/${encodeURIComponent(giftName)}/`
            + `${encodeURIComponent(entry.name)}.png?size=128`,
        };
      }

      if (kind === 'model') {
        return {
          ...base,
          img: `${BASE}/model/${encodeURIComponent(giftName)}/`
            + `${encodeURIComponent(entry.name)}.png?size=256`,
          tgs: `${BASE}/model/${encodeURIComponent(giftName)}/`
            + `${encodeURIComponent(entry.name)}.tgs`,
          jsonUrl: `${BASE}/model/${encodeURIComponent(giftName)}/`
            + `${encodeURIComponent(entry.name)}.json`,
        };
      }

      return base;
    });

  return assignTiers(entries);
}

async function fetchTables(giftName) {
  const encoded = encodeURIComponent(giftName);

  const [models, backdrops, symbols] = await Promise.all([
    getJson(`/models/${encoded}?sorted`),
    getJson(`/backdrops/${encoded}?sorted`),
    getJson(`/symbols/${encoded}?sorted`),
  ]);

  // A gift that is not upgradable has no tables; treat it as missing so the
  // caller falls back rather than rolling from an empty list.
  if (models.missing || backdrops.missing || symbols.missing) return null;

  const tables = {
    gift: giftName,
    source: 'api.changes.tg',
    models: normalise(models.data, 'model', giftName),
    backdrops: normalise(backdrops.data, 'backdrop', giftName),
    patterns: normalise(symbols.data, 'pattern', giftName),
  };

  if (!tables.models.length || !tables.backdrops.length || !tables.patterns.length) {
    return null;
  }
  return tables;
}

/**
 * Attribute tables for one gift, or null when unavailable.
 *
 * @param {string} giftName gift name or numeric id; the API accepts either
 */
async function getAttributeTables(giftName) {
  const key = String(giftName || '').trim();
  if (!key) return null;

  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;

  const pending = inFlight.get(key);
  if (pending) return pending;

  const request = (async () => {
    try {
      const tables = await fetchTables(key);
      cache.set(key, {
        value: tables,
        expires: Date.now() + (tables ? CACHE_TTL_MS : NEGATIVE_TTL_MS),
      });
      if (tables) {
        log.info(`gift attributes loaded for "${key}": `
          + `${tables.models.length} models / ${tables.backdrops.length} backdrops / `
          + `${tables.patterns.length} patterns`);
      } else {
        log.warn(`gift attributes unavailable for "${key}" (unknown or not upgradable)`);
      }
      return tables;
    } catch (e) {
      // Cache the failure briefly so a flaky API is not hammered per upgrade.
      cache.set(key, { value: null, expires: Date.now() + NEGATIVE_TTL_MS });
      log.warn(`gift attribute lookup failed for "${key}": ${e.message}`);
      return null;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, request);
  return request;
}

/**
 * The gift name to look up for a catalogue entry.
 *
 * NFT entries carry the Telegram gift name in `giftKey`. Originals are added by
 * URL, so their numeric id is embedded in the item id and the API accepts that
 * id directly.
 */
function resolveGiftName(shopItem) {
  if (!shopItem) return null;
  if (shopItem.giftKey) return String(shopItem.giftKey);

  const fromId = String(shopItem.id || '').match(/(\d{4,25})/);
  if (fromId) return fromId[1];

  return shopItem.name ? String(shopItem.name) : null;
}


/**
 * Warms attribute tables for upgradable catalogue gifts with small bounded
 * concurrency. This runs after server boot so the first user opening the
 * upgrade modal normally hits RAM instead of waiting on api.changes.tg.
 */
async function warmAttributeTables(items, concurrency = 3) {
  const names = [...new Set((Array.isArray(items) ? items : [])
    .filter((item) => item && item.upgradable !== false)
    .map(resolveGiftName)
    .filter(Boolean))];

  if (!names.length) return { attempted: 0, loaded: 0 };

  let cursor = 0;
  let loaded = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, names.length)) }, async () => {
    while (cursor < names.length) {
      const name = names[cursor];
      cursor += 1;
      const tables = await getAttributeTables(name);
      if (tables) loaded += 1;
    }
  });
  await Promise.all(workers);
  return { attempted: names.length, loaded };
}

/** Clears the cache; used by tests. */
function resetCache() {
  cache.clear();
  inFlight.clear();
}

module.exports = {
  BASE,
  CDN,
  getAttributeTables,
  resolveGiftName,
  assignTiers,
  normalise,
  warmAttributeTables,
  resetCache,
  CACHE_TTL_MS,
  NEGATIVE_TTL_MS,
};
