'use strict';

/**
 * Casino valuation of collectible gifts.
 *
 * A gift is worth its shop price, plus the upgrade price once it is a
 * collectible. A collectible is then multiplied by:
 *
 *   rarity   rarer model / backdrop / pattern (by their real rarity in ‰)
 *   match    the model's own colour matches the backdrop's colour
 *   black    the Black backdrop — the most valuable; a dark or neutral model
 *            on Black adds a further bonus
 *
 * The model's colour is not published anywhere, so it is measured from the
 * model artwork itself: the PNG from api.changes.tg is decoded here (no
 * dependencies — zlib and the PNG filters) and its dominant hue is taken from a
 * saturation-weighted histogram. Results are cached in memory and in the
 * database, so every model is measured once.
 *
 * All coefficients live in `doc.casino.settings.valuation` and are editable in
 * the admin panel.
 */

const zlib = require('zlib');

const db = require('./db');
const helpers = require('./helpers');
const gifts = require('./gifts');
const giftsApi = require('./giftsApi');
const log = require('./log');

const DEFAULTS = {
  rarityRef: 2, // % — attributes at least this common add nothing
  rarityWeight: 0.35, // how much each rare attribute adds
  rarityCap: 3, // one attribute counts at most this many times rarer than rarityRef
  matchMult: 1.6, // model colour matches the backdrop
  hueTolerance: 30, // degrees
  blackMult: 3, // Black backdrop
  blackDarkMult: 1.3, // dark or neutral model on Black
  roundTo: 5,
};

function settings() {
  const doc = db.get();
  const c = doc.casino || (doc.casino = {});
  const s = c.settings || (c.settings = {});
  if (!s.valuation || typeof s.valuation !== 'object') s.valuation = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (s.valuation[k] === undefined) s.valuation[k] = v;
  return s.valuation;
}

function updateSettings(input) {
  const v = settings();
  for (const key of Object.keys(DEFAULTS)) {
    if (input[key] == null || input[key] === '') continue;
    const n = Number(input[key]);
    if (!Number.isFinite(n) || n < 0) throw new Error(`Неверное значение: ${key}`);
    v[key] = n;
  }
  db.save();
  return v;
}

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------

function hexToRgb(hex) {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

/** Decodes an 8-bit, non-interlaced RGB/RGBA PNG into RGBA pixels. */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a png');
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error('unsupported png');
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!bpp) throw new Error('unsupported colour type');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? line[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = v & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      out[o] = line[x * bpp];
      out[o + 1] = line[x * bpp + 1];
      out[o + 2] = line[x * bpp + 2];
      out[o + 3] = bpp === 4 ? line[x * bpp + 3] : 255;
    }
    prev = line;
  }
  return { width, height, pixels: out };
}

/**
 * Dominant colour of an image: hue from a saturation-weighted histogram of
 * the visible, reasonably coloured pixels; a mostly grey image is achromatic.
 */
function dominantColor({ pixels }) {
  const bins = new Array(36).fill(0);
  let visible = 0;
  let coloured = 0;
  let lightSum = 0;
  let satSum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    visible += 1;
    const { h, s, l } = rgbToHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
    lightSum += l;
    if (s < 0.25 || l < 0.12 || l > 0.9) continue;
    coloured += 1;
    satSum += s;
    bins[Math.floor(h / 10) % 36] += s;
  }
  if (!visible) return null;
  const light = lightSum / visible;
  if (coloured / visible < 0.25) return { chromatic: false, h: 0, s: 0, l: light };
  // Smooth over neighbouring bins so a hue on a bin edge is not split.
  let best = 0;
  let bestScore = -1;
  for (let b = 0; b < 36; b += 1) {
    const score = bins[(b + 35) % 36] + bins[b] * 2 + bins[(b + 1) % 36];
    if (score > bestScore) { bestScore = score; best = b; }
  }
  return { chromatic: true, h: best * 10 + 5, s: satSum / coloured, l: light };
}

const inFlight = new Map();

function colorCache() {
  const doc = db.get();
  const c = doc.casino || (doc.casino = {});
  if (!c.colorCache || typeof c.colorCache !== 'object') c.colorCache = {};
  return c.colorCache;
}

/** Dominant colour of one model of one gift, measured once and cached. */
async function modelColor(giftKey, modelName) {
  if (!giftKey || !modelName) return null;
  const key = `${giftKey}|${modelName}`.toLowerCase();
  const cache = colorCache();
  if (cache[key]) return cache[key];
  if (inFlight.has(key)) return inFlight.get(key);

  const task = (async () => {
    try {
      const url = `${giftsApi.BASE}/model/${encodeURIComponent(giftKey)}/${encodeURIComponent(modelName)}.png?size=64`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`http ${res.status}`);
      const color = dominantColor(decodePng(Buffer.from(await res.arrayBuffer())));
      if (color) {
        cache[key] = { ...color, h: Math.round(color.h), s: Math.round(color.s * 100) / 100, l: Math.round(color.l * 100) / 100 };
        db.save();
      }
      return cache[key] || null;
    } catch (e) {
      log.warn(`casino: model colour for ${giftKey} / ${modelName} unavailable: ${e.message}`);
      return null;
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, task);
  return task;
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// ---------------------------------------------------------------------------
// Valuation
// ---------------------------------------------------------------------------

function shopItemOf(itemId) {
  return db.get().shop_items.find((i) => i.id === String(itemId || '')) || null;
}

function rarityFactor(percent, v) {
  const p = Number(percent);
  if (!Number.isFinite(p) || p <= 0) return 1;
  return Math.min(v.rarityCap, Math.max(1, v.rarityRef / p));
}

/**
 * Estimated value of a gift record (profile or casino), with the reasoning.
 * Returns null when the gift's catalogue entry is unknown.
 */
async function estimate(rec) {
  const item = shopItemOf(rec.itemId);
  if (!item) return null;
  const v = settings();
  const up = rec.upgrade;
  const base = helpers.toInt(item.price, 0) + (up ? gifts.getUpgradePrice(item) : 0);
  const out = { base, rarity: 1, match: false, black: false, darkOnBlack: false, parts: [] };
  if (!up) {
    out.value = base;
    return out;
  }

  const factors = [
    ['Модель', up.model],
    ['Фон', up.backdrop],
    ['Узор', up.pattern],
  ].map(([label, a]) => ({ label, name: a && a.name, percent: a && a.rarityPercent, f: rarityFactor(a && a.rarityPercent, v) }));
  out.rarity = 1 + v.rarityWeight * factors.reduce((sum, x) => sum + (x.f - 1), 0);
  out.parts = factors.map((x) => ({ label: x.label, name: x.name, percent: x.percent ?? null }));

  const giftKey = giftsApi.resolveGiftName(item);
  let model = null;
  if (up.model && up.model.hue != null && up.attributeSource === 'builtin') {
    model = { chromatic: true, h: up.model.hue, s: 0.6, l: 0.5 };
  } else {
    model = await modelColor(giftKey, up.model && up.model.name);
  }
  const bdRgb = hexToRgb(up.backdrop && up.backdrop.centerColor);
  const backdrop = bdRgb ? rgbToHsl(...bdRgb) : null;
  out.black = Boolean(up.backdrop && String(up.backdrop.name).toLowerCase() === 'black');

  if (model && backdrop && !out.black) {
    const bdChromatic = backdrop.s >= 0.2;
    if (model.chromatic && bdChromatic) out.match = hueDistance(model.h, backdrop.h) <= v.hueTolerance;
    else if (!model.chromatic && !bdChromatic) out.match = Math.abs(model.l - backdrop.l) < 0.35;
  }
  if (out.black && model) out.darkOnBlack = !model.chromatic || model.l < 0.3;
  out.modelColor = model;
  out.backdropColor = backdrop ? { h: Math.round(backdrop.h), s: Math.round(backdrop.s * 100) / 100, l: Math.round(backdrop.l * 100) / 100 } : null;

  let value = base * out.rarity;
  if (out.match) value *= v.matchMult;
  if (out.black) value *= v.blackMult * (out.darkOnBlack ? v.blackDarkMult : 1);
  const step = Math.max(1, helpers.toInt(v.roundTo, 1));
  out.value = Math.max(1, Math.round(value / step) * step);
  return out;
}

module.exports = {
  DEFAULTS,
  settings,
  updateSettings,
  estimate,
  modelColor,
  decodePng,
  dominantColor,
  rgbToHsl,
  hueDistance,
};
