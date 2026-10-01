'use strict';

/**
 * Premium — a paid status that unlocks profile customization.
 *
 *   players   buy a plan (days of Premium) for nights; buying again extends it
 *   admins    set the plans and prices, grant Premium to anyone (for N days or
 *             forever) and take it away
 *
 * Status lives on the account: `user.premiumUntil` (ISO date) or
 * `user.premiumForever`. Neither is in the profile editor's allowlist, so only
 * this module changes them. Plans, settings and the purchase log live in
 * `doc.premium`.
 *
 * Premium-only cosmetics (name gradient, avatar frames and glow, presets,
 * profile tint, card background colour/photo, avatar decoration, animated
 * gradient, banner preset, profile dynamics) are kept on the account even when
 * Premium lapses, but `applyView` hides them from everyone until it is renewed.
 */

const db = require('./db');
const helpers = require('./helpers');

const DAY = 24 * 60 * 60 * 1000;

const DEFAULT_PLANS = [
  { id: 'month', title: '1 месяц', days: 30, price: 299, enabled: true },
  { id: 'quarter', title: '3 месяца', days: 90, price: 799, enabled: true },
  { id: 'year', title: '1 год', days: 365, price: 2490, enabled: true },
];

const DEFAULTS = {
  enabled: true,
};

const LOG_LIMIT = 2000;

class PremiumError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function state() {
  const doc = db.get();
  if (!doc.premium || typeof doc.premium !== 'object') doc.premium = {};
  const s = doc.premium;
  // Fill missing defaults in place: callers keep references to these objects.
  if (!s.settings || typeof s.settings !== 'object') s.settings = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (s.settings[k] === undefined) s.settings[k] = v;
  if (!Array.isArray(s.settings.plans) || !s.settings.plans.length) {
    s.settings.plans = DEFAULT_PLANS.map((p) => ({ ...p }));
  }
  if (!Array.isArray(s.log)) s.log = [];
  if (!s.sold) s.sold = 0;
  if (!s.revenue) s.revenue = 0;
  return s;
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

function untilMs(user) {
  const t = Date.parse(user && user.premiumUntil);
  return Number.isFinite(t) ? t : 0;
}

function isActive(user) {
  if (!user || typeof user !== 'object') return false;
  if (user.premiumForever) return true;
  return untilMs(user) > Date.now();
}

function statusOf(user) {
  return {
    active: isActive(user),
    forever: Boolean(user && user.premiumForever),
    until: user && user.premiumUntil ? user.premiumUntil : null,
    since: user && user.premiumSince ? user.premiumSince : null,
  };
}

/** Adds `days` of Premium on top of whatever is left. */
function extend(user, days) {
  if (!isActive(user)) user.premiumSince = new Date().toISOString();
  const base = Math.max(Date.now(), untilMs(user));
  user.premiumUntil = new Date(base + days * DAY).toISOString();
}

function log(kind, user, extra) {
  const s = state();
  s.log.unshift({ kind, login: user.login, at: new Date().toISOString(), ...extra });
  if (s.log.length > LOG_LIMIT) s.log.length = LOG_LIMIT;
}

// ---------------------------------------------------------------------------
// Cosmetics
// ---------------------------------------------------------------------------

const DECORATIONS = ['none', 'stars'];
const BANNER_EFFECTS = ['none', 'blur', 'grain', 'vignette', 'cinematic'];
const MOODS = ['none', 'rain', 'snow', 'fog', 'stars'];
const FONTS = ['default', 'outfit', 'jakarta', 'system', 'serif', 'mono'];
// Nickname animation (Premium) and its speed.
const NAME_ANIMATIONS = ['none', 'shift', 'shine', 'pulse', 'neon', 'aurora', 'glitch'];
const NAME_SPEEDS = ['slow', 'normal', 'fast'];
const PROFILE_THEMES = ['default', 'graphite', 'navy', 'plum'];

const pick = (list, v, d) => (list.includes(String(v)) ? String(v) : d);

function cleanCosmetics(raw) {
  const x = raw && typeof raw === 'object' ? raw : {};
  const d = x.dynamics && typeof x.dynamics === 'object' ? x.dynamics : {};
  return {
    avatarDecoration: pick(DECORATIONS, x.avatarDecoration, 'none'),
    animatedGradient: Boolean(x.animatedGradient),
    // Accounts from before name animations had only "animatedGradient": keep
    // their name moving with the original effect.
    nameAnimation: pick(NAME_ANIMATIONS, x.nameAnimation, x.animatedGradient ? 'shift' : 'none'),
    nameAnimationSpeed: pick(NAME_SPEEDS, x.nameAnimationSpeed, 'normal'),
    bannerEffect: pick(BANNER_EFFECTS, x.bannerEffect, 'none'),
    dynamics: {
      motion: Boolean(d.motion),
      avatarHover: d.avatarHover !== false,
      mood: pick(MOODS, d.mood, 'none'),
      font: pick(FONTS, d.font, 'default'),
    },
  };
}

function setCosmetics(user, raw) {
  if (!isActive(user)) throw new PremiumError('Оформление доступно только с Premium', 403);
  user.premiumCosmetics = cleanCosmetics(raw);
  db.save();
  return user.premiumCosmetics;
}

/**
 * What other people (and the owner) see. Stored cosmetics stay on the account
 * record; a copy without Premium shows the defaults. Values are replaced
 * rather than deleted so the client's local cosmetics cache cannot fill them in.
 */
function applyView(user, copy) {
  copy.premium = statusOf(user);
  if (copy.premium.active) {
    copy.premiumCosmetics = cleanCosmetics(user.premiumCosmetics);
    return copy;
  }
  copy.premiumCosmetics = cleanCosmetics(null);
  copy.nameGradient = { enabled: false, start: '#ec4899', end: '#8b5cf6' };
  copy.avatarFrameStyle = 'none';
  copy.avatarFrameColors = { start: '#ec4899', end: '#8b5cf6' };
  copy.avatarGlowIntensity = 'medium';
  copy.cosmeticPreset = 'custom';
  copy.profileTheme = 'default';
  const hb = user.profileSurface && user.profileSurface.headerBackground;
  if (hb && typeof hb === 'object' && hb.mode !== 'theme') {
    copy.profileSurface = { headerBackground: { ...hb, mode: 'theme', preset: 'theme' } };
  }
  return copy;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function storeView(user) {
  const { settings } = state();
  return {
    enabled: settings.enabled,
    plans: settings.plans.filter((p) => p.enabled !== false).map((p) => ({
      id: p.id, title: p.title, days: p.days, price: p.price,
    })),
    status: user ? statusOf(user) : null,
    balance: user ? helpers.toInt(user.points, 0) : null,
  };
}

function buy(user, planId) {
  const { settings } = state();
  if (!settings.enabled) throw new PremiumError('Продажа Premium сейчас закрыта');
  if (user.premiumForever) throw new PremiumError('У вас уже бессрочный Premium');
  const plan = settings.plans.find((p) => p.id === String(planId || '') && p.enabled !== false);
  if (!plan) throw new PremiumError('Тариф не найден');
  const price = helpers.toInt(plan.price, 0);
  const balance = helpers.toInt(user.points, 0);
  if (balance < price) throw new PremiumError(`Недостаточно nights. Нужно ${price}, у вас ${balance}`);

  user.points = balance - price;
  extend(user, plan.days);
  const s = state();
  s.sold += 1;
  s.revenue += price;
  log('buy', user, { plan: plan.id, title: plan.title, days: plan.days, price, until: user.premiumUntil });
  db.save();
  return { plan, price, status: statusOf(user) };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

function updateSettings(input) {
  const s = state();
  const cfg = s.settings;
  if (input.enabled != null) cfg.enabled = Boolean(input.enabled);
  if (Array.isArray(input.plans)) {
    const seen = new Set();
    const plans = input.plans.slice(0, 8).map((p, i) => {
      const days = Number(p && p.days);
      const price = Number(p && p.price);
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw new PremiumError(`Тариф ${i + 1}: срок от 1 до 3650 дней`);
      if (!Number.isInteger(price) || price < 0 || price > 100000000) throw new PremiumError(`Тариф ${i + 1}: неверная цена`);
      let id = String((p && p.id) || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || `plan${days}`;
      while (seen.has(id)) id += 'x';
      seen.add(id);
      const title = String((p && p.title) || '').trim().slice(0, 32) || `${days} дн.`;
      return { id, title, days, price, enabled: p.enabled !== false };
    });
    if (!plans.length) throw new PremiumError('Нужен хотя бы один тариф');
    cfg.plans = plans;
  }
  db.save();
  return cfg;
}

function findUser(login) {
  const user = helpers.findUserByLogin(login);
  if (!user) throw new PremiumError('Пользователь не найден', 404);
  return user;
}

function grant(admin, login, { days, forever } = {}) {
  const user = findUser(login);
  if (forever) {
    user.premiumForever = true;
    if (!user.premiumSince) user.premiumSince = new Date().toISOString();
  } else {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 36500) throw new PremiumError('Срок: от 1 до 36500 дней');
    extend(user, n);
  }
  log('grant', user, { by: admin.login, days: forever ? null : Number(days), forever: Boolean(forever), until: user.premiumUntil || null });
  db.save();
  return user;
}

function revoke(admin, login) {
  const user = findUser(login);
  if (!isActive(user)) throw new PremiumError('У пользователя нет Premium');
  user.premiumForever = false;
  user.premiumUntil = new Date(Date.now() - 1000).toISOString();
  log('revoke', user, { by: admin.login });
  db.save();
  return user;
}

function adminList() {
  const s = state();
  const users = (db.get().users || []).filter((u) => u && (u.premiumForever || u.premiumUntil));
  const members = users.map((u) => ({
    login: u.login,
    name: u.name || u.login,
    avatarImg: u.avatarImg || null,
    handleColor: u.handleColor || null,
    ...statusOf(u),
  })).sort((a, b) => Number(b.active) - Number(a.active)
    || Number(b.forever) - Number(a.forever)
    || String(b.until || '').localeCompare(String(a.until || '')));
  return {
    settings: s.settings,
    stats: {
      active: members.filter((m) => m.active).length,
      sold: s.sold,
      revenue: s.revenue,
    },
    members,
    log: s.log.slice(0, 100),
  };
}

module.exports = {
  PremiumError,
  DEFAULT_PLANS,
  isActive,
  statusOf,
  cleanCosmetics,
  setCosmetics,
  applyView,
  storeView,
  buy,
  updateSettings,
  grant,
  revoke,
  adminList,
  PROFILE_THEMES,
};
