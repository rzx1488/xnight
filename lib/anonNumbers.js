'use strict';

/**
 * Anonymous numbers (+888), like Telegram's collectible numbers on Fragment.
 *
 *   players   can only buy +888 numbers from the store: a random number, or
 *             with `prettyChance` a "beautiful" one (8888 8888, 1234 5678…)
 *   admins    can grant any number with any country code, and revoke it
 *
 * Numbers live on the owner's record (`user.anonNumbers`) as
 *   { number: '88801234567', display: '+888 0123 4567', price, acquiredAt,
 *     market, source: 'store' | 'admin', pretty }
 * — a field the profile editor does not accept, so only the server can
 * change it. Store settings and the sales log are in `doc.anonNumbers`.
 *
 * api.changes.tg only covers gifts, so numbers are generated here.
 */

const crypto = require('crypto');

const db = require('./db');
const helpers = require('./helpers');

const DEFAULTS = {
  enabled: true,
  price: 1000, // Larpton (points)
  prettyPrice: 0, // extra charge when a beautiful number is drawn (0 = none)
  stock: 100, // numbers left for sale; -1 = unlimited
  prettyChance: 0.05, // 0..1
  maxPerUser: 3,
  marketName: 'XNight',
  digits: 8, // after +888
};

const LOG_LIMIT = 2000;

class NumberError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function store() {
  const doc = db.get();
  if (!doc.anonNumbers || typeof doc.anonNumbers !== 'object') doc.anonNumbers = {};
  const s = doc.anonNumbers;
  // Fill missing defaults in place: callers keep references to this object.
  if (!s.settings || typeof s.settings !== 'object') s.settings = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (s.settings[k] === undefined) s.settings[k] = v;
  if (!Array.isArray(s.log)) s.log = [];
  if (!s.sold) s.sold = 0;
  return s;
}

function numbersOf(user) {
  if (!Array.isArray(user.anonNumbers)) user.anonNumbers = [];
  return user.anonNumbers;
}

/** Digits only, e.g. "+888 0123 4567" -> "88801234567". */
function normalize(raw) {
  return String(raw || '').replace(/\D/g, '');
}

/** "+888 0123 4567" for +888; other codes keep the grouping the admin typed. */
function formatNumber(digits, typed) {
  if (digits.startsWith('888') && digits.length === 11) {
    return `+888 ${digits.slice(3, 7)} ${digits.slice(7)}`;
  }
  const t = String(typed || '').trim().replace(/\s+/g, ' ');
  return t.startsWith('+') ? t : `+${digits}`;
}

function allNumbers() {
  const out = new Map();
  for (const u of db.get().users) {
    for (const n of Array.isArray(u.anonNumbers) ? u.anonNumbers : []) out.set(n.number, { user: u, entry: n });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

const rd = () => String(crypto.randomInt(10));
const PRETTY = [
  () => rd().repeat(8), // 7777 7777
  () => rd().repeat(4) + rd().repeat(4), // 1111 2222
  () => (rd() + rd()).repeat(4), // 1212 1212
  () => (rd() + rd() + rd() + rd()).repeat(2), // 1234 1234
  () => { // 0123 4567 / 9876 5432
    const up = crypto.randomInt(2) === 0;
    const start = up ? crypto.randomInt(3) : 7 + crypto.randomInt(3);
    return Array.from({ length: 8 }, (_, i) => String(up ? start + i : start - i)).join('');
  },
  () => { const h = rd() + rd() + rd() + rd(); return h + h.split('').reverse().join(''); }, // 1234 4321
  () => { const a = rd(); const b = rd(); const c = rd(); const d = rd(); return a + a + b + b + c + c + d + d; }, // 1122 3344
  () => '8888' + rd() + rd() + rd() + rd(), // 8888 xxxx
  () => rd() + rd() + rd() + rd() + '0000', // xxxx 0000
];

/** A number is "beautiful" when its 8 digits follow one of the patterns above. */
function isPretty(digits) {
  const d = digits.slice(-8);
  if (d.length !== 8) return false;
  if (/^(\d)\1{7}$/.test(d)) return true;
  if (/^(\d)\1{3}(\d)\2{3}$/.test(d)) return true;
  if (/^(\d\d)\1{3}$/.test(d)) return true;
  if (/^(\d{4})\1$/.test(d)) return true;
  if (d.slice(0, 4) === d.slice(4).split('').reverse().join('')) return true;
  if (/^(\d)\1(\d)\2(\d)\3(\d)\4$/.test(d)) return true;
  if (/^8888/.test(d) || /0000$/.test(d)) return true;
  const steps = d.split('').map(Number);
  const diff = steps[1] - steps[0];
  if ((diff === 1 || diff === -1) && steps.every((v, i) => i === 0 || v - steps[i - 1] === diff)) return true;
  return false;
}

function generate(pretty) {
  const taken = allNumbers();
  for (let i = 0; i < 200; i += 1) {
    const body = pretty ? PRETTY[crypto.randomInt(PRETTY.length)]()
      : Array.from({ length: store().settings.digits }, rd).join('');
    const digits = `888${body}`;
    if (!taken.has(digits) && (pretty || !isPretty(digits))) return digits;
  }
  throw new NumberError('Не удалось подобрать свободный номер — попробуйте ещё раз', 503);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function log(action, entry, user, by) {
  const s = store();
  s.log.push({ at: Date.now(), action, number: entry.number, display: entry.display,
    login: user ? helpers.normHandle(user.login) : null, price: entry.price || 0, by: by || null });
  if (s.log.length > LOG_LIMIT) s.log.splice(0, s.log.length - LOG_LIMIT);
}

function storeView(user) {
  const { settings, sold } = store();
  return {
    enabled: settings.enabled,
    price: settings.price,
    prettyPrice: settings.prettyPrice,
    stock: settings.stock,
    prettyChance: settings.prettyChance,
    maxPerUser: settings.maxPerUser,
    marketName: settings.marketName,
    sold,
    owned: user ? numbersOf(user).length : 0,
  };
}

/** Buys a random +888 number; stars are only taken once a free number is found. */
function buy(user) {
  const s = store();
  const cfg = s.settings;
  if (!cfg.enabled) throw new NumberError('Продажа номеров сейчас закрыта');
  if (cfg.stock === 0) throw new NumberError('Номера закончились — загляните позже');
  const mine = numbersOf(user);
  if (cfg.maxPerUser > 0 && mine.length >= cfg.maxPerUser) {
    throw new NumberError(`Можно купить не больше ${cfg.maxPerUser} номеров`);
  }

  const pretty = crypto.randomInt(1000000) < Math.round(Math.max(0, Math.min(1, cfg.prettyChance)) * 1000000);
  const digits = generate(pretty);
  const price = helpers.toInt(cfg.price, 0) + (pretty ? helpers.toInt(cfg.prettyPrice, 0) : 0);
  const balance = helpers.toInt(user.points, 0);
  if (balance < price) throw new NumberError(`Недостаточно Larpton. Нужно ${price}, у вас ${balance}`);

  user.points = balance - price;
  const entry = {
    number: digits,
    display: formatNumber(digits),
    price,
    acquiredAt: new Date().toISOString(),
    market: cfg.marketName,
    source: 'store',
    pretty,
  };
  mine.push(entry);
  if (cfg.stock > 0) cfg.stock -= 1;
  s.sold += 1;
  log('buy', entry, user);
  db.save();
  return entry;
}

function info(raw) {
  const digits = normalize(raw);
  const found = allNumbers().get(digits);
  if (!found) throw new NumberError('Номер не найден', 404);
  const { user, entry } = found;
  return {
    number: entry.number,
    display: entry.display,
    price: entry.price || 0,
    acquiredAt: entry.acquiredAt || null,
    market: entry.market || store().settings.marketName,
    source: entry.source || 'store',
    pretty: Boolean(entry.pretty),
    owner: { login: user.login, name: user.name || user.login, avatarImg: user.avatarImg || null },
  };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

function updateSettings(input) {
  const cfg = store().settings;
  const num = (key, min, max) => {
    if (input[key] == null || input[key] === '') return;
    const v = Number(input[key]);
    if (!Number.isFinite(v) || v < min || (max != null && v > max)) throw new NumberError(`Неверное значение: ${key}`);
    cfg[key] = v;
  };
  num('price', 0);
  num('prettyPrice', 0);
  num('stock', -1);
  num('prettyChance', 0, 1);
  num('maxPerUser', 0);
  num('digits', 4, 10);
  if (input.enabled != null) cfg.enabled = Boolean(input.enabled);
  if (input.marketName != null && String(input.marketName).trim()) cfg.marketName = String(input.marketName).trim().slice(0, 32);
  cfg.stock = Math.floor(cfg.stock);
  db.save();
  return cfg;
}

/**
 * Gives a number to a player. Any country code is accepted from an admin
 * ("+7 999 123-45-67"); without a number a free +888 one is generated.
 */
function grant(adminLogin, { login, number, pretty, price, market }) {
  const user = helpers.findUserByAnyHandle(login);
  if (!user) throw new NumberError('Пользователь не найден', 404);
  let digits;
  let display;
  if (number) {
    digits = normalize(number);
    if (digits.length < 5 || digits.length > 15) throw new NumberError('Номер: от 5 до 15 цифр, с кодом страны');
    if (allNumbers().has(digits)) throw new NumberError('Этот номер уже кому-то принадлежит');
    display = formatNumber(digits, number);
  } else {
    digits = generate(Boolean(pretty));
    display = formatNumber(digits);
  }
  const entry = {
    number: digits,
    display,
    price: Math.max(0, helpers.toInt(price, 0)),
    acquiredAt: new Date().toISOString(),
    market: String(market || store().settings.marketName).trim().slice(0, 32) || store().settings.marketName,
    source: 'admin',
    pretty: isPretty(digits),
  };
  numbersOf(user).push(entry);
  log('grant', entry, user, helpers.normHandle(adminLogin));
  db.save();
  return { user, entry };
}

function revoke(adminLogin, raw) {
  const digits = normalize(raw);
  const found = allNumbers().get(digits);
  if (!found) throw new NumberError('Номер не найден', 404);
  const list = numbersOf(found.user);
  list.splice(list.indexOf(found.entry), 1);
  log('revoke', found.entry, found.user, helpers.normHandle(adminLogin));
  db.save();
  return found;
}

/** Changes a number's digits in place (e.g. a new country code), keeping its history. */
function edit(adminLogin, raw, { number, price, market }) {
  const found = allNumbers().get(normalize(raw));
  if (!found) throw new NumberError('Номер не найден', 404);
  const e = found.entry;
  if (number) {
    const digits = normalize(number);
    if (digits.length < 5 || digits.length > 15) throw new NumberError('Номер: от 5 до 15 цифр, с кодом страны');
    if (digits !== e.number && allNumbers().has(digits)) throw new NumberError('Этот номер уже кому-то принадлежит');
    e.number = digits;
    e.display = formatNumber(digits, number);
    e.pretty = isPretty(digits);
  }
  if (price != null && price !== '') e.price = Math.max(0, helpers.toInt(price, 0));
  if (market != null && String(market).trim()) e.market = String(market).trim().slice(0, 32);
  log('edit', e, found.user, helpers.normHandle(adminLogin));
  db.save();
  return found;
}

/** A free +888 number to show before granting (not reserved). */
function suggest(pretty) {
  const digits = generate(Boolean(pretty));
  return { number: digits, display: formatNumber(digits), pretty: isPretty(digits) };
}

/** Whether a number is free, and how it would be shown. */
function check(raw) {
  const digits = normalize(raw);
  if (digits.length < 5 || digits.length > 15) return { valid: false };
  const owner = allNumbers().get(digits);
  return {
    valid: true,
    number: digits,
    display: formatNumber(digits, raw),
    pretty: isPretty(digits),
    owner: owner ? { login: owner.user.login, name: owner.user.name || owner.user.login } : null,
  };
}

function adminList() {
  const rows = [];
  for (const [, { user, entry }] of allNumbers()) {
    rows.push({ ...entry, login: user.login, name: user.name || user.login });
  }
  rows.sort((a, b) => String(b.acquiredAt).localeCompare(String(a.acquiredAt)));
  const s = store();
  return { settings: s.settings, sold: s.sold, numbers: rows, log: s.log.slice(-200).reverse() };
}

module.exports = {
  NumberError,
  DEFAULTS,
  storeView,
  buy,
  info,
  updateSettings,
  grant,
  revoke,
  edit,
  adminList,
  suggest,
  check,
  isPretty,
  normalize,
  formatNumber,
};
