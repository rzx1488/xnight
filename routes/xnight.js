'use strict';

/**
 * XNight profile extensions for the VPS build.
 *
 * Keeps the existing XNight user/database model intact and stores the new
 * profile-only data in a separate top-level document keyed by immutable user id.
 * This avoids widening the legacy /api/update_user surface and keeps large
 * profile media out of /api/db unless a profile is actually opened.
 */

const express = require('express');
const db = require('../lib/db');
const helpers = require('../lib/helpers');
const ws = require('../lib/websocket');
const media = require('../lib/media');
const { requireAuth } = require('../lib/middleware/auth');
const rateLimit = require('../lib/middleware/rateLimit');

const router = express.Router();

const DAY_MS = 24 * 60 * 60 * 1000;
const VIEW_DEDUPE_MS = 6 * 60 * 60 * 1000;
const viewDedupe = new Map();

const BUCKET_LIMITS = {
  v9: 7 * 1024 * 1024,
  v12: 22 * 1024 * 1024,
  v13: 128 * 1024,
  v33: 128 * 1024,
};

// Free profile details only. Name gradient, avatar frames, presets and the
// profile tint are Premium and live on the account (routes/social.js),
// where the server hides them without Premium; copies kept here used to be
// laid over that and showed them to everyone.
const CORE_FIELDS = [
  'customStatus',
  'bannerSettings',
  'mainLink',
  'socialLinks',
];

/**
 * Favourite gifts the owner still has. A favourite points at a gift record
 * (`gift_…`) or at a plain inventory copy (`inventory:<itemId>:<n>`); a gift
 * that was sold, transferred or put into the casino drops out, and gifts the
 * owner hid are not shown to other people.
 */
function liveFavorites(user, list, viewer) {
  if (!Array.isArray(list)) return [];
  const gifts = Array.isArray(user.receivedGifts) ? user.receivedGifts : [];
  const ids = new Set(gifts.map((g) => String(g && g.id != null ? g.id : '')));
  const isOwner = Boolean(viewer && String(viewer.id) === String(user.id));
  const hidden = new Set(isOwner ? [] : (Array.isArray(user.hiddenProfileGiftKeys) ? user.hiddenProfileGiftKeys : [])
    .map(String).filter((k) => k.startsWith('gift:')).map((k) => k.slice(5)));
  // Inventory copies that have no gift record of their own.
  const spare = {};
  for (const itemId of Array.isArray(user.inventory) ? user.inventory : []) spare[itemId] = (spare[itemId] || 0) + 1;
  for (const g of gifts) if (g && spare[g.itemId]) spare[g.itemId] -= 1;
  return list.filter((f) => {
    const id = String(f && f.id != null ? f.id : '');
    if (ids.has(id)) return !hidden.has(id);
    if (id.startsWith('inventory:')) return (spare[f.itemId] || 0) > 0;
    return false;
  }).slice(0, 3);
}

function publicBuckets(rec, user, viewer) {
  const buckets = cloneJson(rec.buckets, {});
  if (buckets.v9 && typeof buckets.v9 === 'object' && 'favoriteGifts' in buckets.v9) {
    buckets.v9.favoriteGifts = liveFavorites(user, buckets.v9.favoriteGifts, viewer);
  }
  // Premium-only extras are stored on the account (premiumCosmetics).
  if (buckets.v9 && typeof buckets.v9 === 'object') {
    delete buckets.v9.avatarDecoration;
    delete buckets.v9.animatedGradient;
    delete buckets.v9.bannerEffect;
  }
  return buckets;
}

function cleanHandle(value) {
  return helpers.normHandle(value);
}

function jsonBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value == null ? null : value), 'utf8');
  } catch (_) {
    return Infinity;
  }
}

function cloneJson(value, fallback) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_) {
    return fallback;
  }
}

function ensureStore(doc) {
  if (!doc.xnightProfiles || typeof doc.xnightProfiles !== 'object' || Array.isArray(doc.xnightProfiles)) {
    doc.xnightProfiles = {};
  }
  return doc.xnightProfiles;
}

function recordKey(user) {
  return String(user && user.id != null ? user.id : cleanHandle(user && user.login));
}

function getRecord(doc, user, create = true) {
  const store = ensureStore(doc);
  const id = recordKey(user);
  if (!id) return null;
  if (!store[id] && create) {
    store[id] = { core: {}, buckets: {}, moments: [], views: 0 };
  }
  const rec = store[id] || null;
  if (!rec) return null;
  if (!rec.core || typeof rec.core !== 'object' || Array.isArray(rec.core)) rec.core = {};
  if (!rec.buckets || typeof rec.buckets !== 'object' || Array.isArray(rec.buckets)) rec.buckets = {};
  if (!Array.isArray(rec.moments)) rec.moments = [];
  if (!Number.isFinite(Number(rec.views))) rec.views = 0;
  return rec;
}

function pruneMoments(rec) {
  if (!rec) return [];
  const now = Date.now();
  const clean = (Array.isArray(rec.moments) ? rec.moments : [])
    .filter((m) => m && m.id && m.media && Number(m.createdAt) > 0 && now - Number(m.createdAt) < DAY_MS)
    .slice(-3);
  if (clean.length !== rec.moments.length) rec.moments = clean;
  return clean;
}

function sanitizeCore(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const field of CORE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(input, field)) {
      out[field] = cloneJson(input[field], null);
    }
  }
  return out;
}

function sanitizeBucket(bucket, data) {
  if (!Object.prototype.hasOwnProperty.call(BUCKET_LIMITS, bucket)) return null;
  const copy = cloneJson(data && typeof data === 'object' ? data : {}, {});
  if (jsonBytes(copy) > BUCKET_LIMITS[bucket]) return null;
  return copy;
}

function momentSummary(moment, viewerLogin) {
  const viewers = Array.isArray(moment.viewers) ? moment.viewers.map(cleanHandle).filter(Boolean) : [];
  return {
    id: String(moment.id),
    createdAt: Number(moment.createdAt) || Date.now(),
    type: moment.type === 'video' ? 'video' : 'image',
    caption: String(moment.caption || '').slice(0, 100),
    viewerCount: viewers.length,
    viewedByMe: Boolean(viewerLogin && viewers.includes(viewerLogin)),
  };
}

function fullMoment(moment, viewer, owner) {
  const viewerLogin = cleanHandle(viewer && viewer.login);
  const ownerLogin = cleanHandle(owner && owner.login);
  const isOwner = viewer && owner && String(viewer.id) === String(owner.id);
  const isAdmin = Boolean(viewer && viewer.isAdmin);
  const viewers = Array.isArray(moment.viewers) ? moment.viewers.map(cleanHandle).filter(Boolean) : [];
  const viewedByMe = Boolean(viewerLogin && viewers.includes(viewerLogin));

  const out = {
    id: String(moment.id),
    createdAt: Number(moment.createdAt) || Date.now(),
    media: String(moment.media || ''),
    type: moment.type === 'video' ? 'video' : 'image',
    caption: String(moment.caption || '').slice(0, 100),
    viewerCount: viewers.length,
    viewedByMe,
  };

  if (isOwner || isAdmin) {
    out.viewers = viewers;
    if (Array.isArray(moment.replies)) out.replies = cloneJson(moment.replies, []).slice(-100);
  } else {
    // Existing profile UI only needs to know whether the current viewer saw it.
    out.viewers = viewedByMe && viewerLogin && viewerLogin !== ownerLogin ? [viewerLogin] : [];
  }
  return out;
}

function publicStateFor(doc, user, viewer, full = false) {
  const rec = getRecord(doc, user, false) || { core: {}, buckets: {}, moments: [], views: 0 };
  const moments = pruneMoments(rec);
  const viewerLogin = cleanHandle(viewer && viewer.login);

  return {
    login: cleanHandle(user.login),
    userId: user.id,
    core: sanitizeCore(rec.core),
    buckets: full
      ? publicBuckets(rec, user, viewer)
      : {
          v13: cloneJson(rec.buckets && rec.buckets.v13, {}),
          v33: cloneJson(rec.buckets && rec.buckets.v33, {}),
        },
    views: Math.max(0, Number(rec.views) || 0),
    moments: full
      ? moments.map((m) => fullMoment(m, viewer, user))
      : moments.map((m) => momentSummary(m, viewerLogin)),
  };
}

router.get('/xnight/summary', requireAuth, (req, res) => {
  const doc = db.get();
  const profiles = doc.users.map((u) => publicStateFor(doc, u, req.user, false));
  res.json({ success: true, profiles });
});

router.get('/xnight/profile/:handle', requireAuth, (req, res) => {
  const user = helpers.findUserByAnyHandle(req.params.handle);
  if (!user) return res.status(404).json({ error: 'Пользователь не найден', code: 'not_found' });
  const doc = db.get();
  return res.json({ success: true, profile: publicStateFor(doc, user, req.user, true) });
});

router.post('/xnight/profile/save', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const rec = getRecord(doc, req.user, true);
  const incoming = req.body || {};

  const core = media.externalizePublicDeep(sanitizeCore(incoming.core));
  if (jsonBytes(core) > 256 * 1024) {
    return res.status(413).json({ error: 'Настройки профиля слишком большие', code: 'too_large' });
  }
  rec.core = { ...rec.core, ...core };

  const buckets = incoming.buckets && typeof incoming.buckets === 'object' ? incoming.buckets : {};
  const prevMode = helpers.presenceModeOf(req.user);
  for (const bucket of Object.keys(BUCKET_LIMITS)) {
    if (!Object.prototype.hasOwnProperty.call(buckets, bucket)) continue;
    const clean = media.externalizePublicDeep(sanitizeBucket(bucket, buckets[bucket]));
    if (clean == null) {
      return res.status(413).json({ error: `Слишком большой блок профиля: ${bucket}`, code: 'too_large' });
    }
    rec.buckets[bucket] = clean;
  }

  db.save();
  ws.invalidate('xnight', { login: cleanHandle(req.user.login), action: 'profile_saved' });
  syncPresenceMode(req.user, prevMode);
  return res.json({ success: true });
});

/** After a presence-mode change: hide at once when going invisible, reappear otherwise. */
function syncPresenceMode(user, prevMode) {
  const mode = helpers.presenceModeOf(user);
  if (mode === prevMode) return;
  const login = cleanHandle(user.login);
  if (mode === 'invisible') {
    ws.broadcast({ type: 'user_offline', userHandle: login, hidden: true });
  } else if (prevMode === 'invisible' && ws.socketCount(login) > 0) {
    ws.recordOnline(login);
  }
}

router.post('/xnight/profile/bucket', requireAuth, rateLimit.write(), (req, res) => {
  const bucket = String(req.body && req.body.bucket || '');
  if (!Object.prototype.hasOwnProperty.call(BUCKET_LIMITS, bucket)) {
    return res.status(400).json({ error: 'Неизвестный блок профиля', code: 'bad_bucket' });
  }
  const clean = media.externalizePublicDeep(sanitizeBucket(bucket, req.body && req.body.data));
  if (clean == null) {
    return res.status(413).json({ error: 'Блок профиля слишком большой', code: 'too_large' });
  }
  const prevMode = helpers.presenceModeOf(req.user);
  const rec = getRecord(db.get(), req.user, true);
  rec.buckets[bucket] = clean;
  db.save();
  ws.invalidate('xnight', { login: cleanHandle(req.user.login), bucket, action: 'bucket_saved' });
  if (bucket === 'v13') syncPresenceMode(req.user, prevMode);
  return res.json({ success: true });
});

router.post('/xnight/moments/sync', requireAuth, rateLimit.write(), (req, res) => {
  const incoming = Array.isArray(req.body && req.body.moments) ? req.body.moments.slice(-3) : [];
  if (jsonBytes(incoming) > 8 * 1024 * 1024) {
    return res.status(413).json({ error: 'Moments слишком большие', code: 'too_large' });
  }

  const rec = getRecord(db.get(), req.user, true);
  const oldById = new Map(pruneMoments(rec).map((m) => [String(m.id), m]));
  const now = Date.now();
  const next = [];

  for (const raw of incoming) {
    if (!raw || !raw.id || !raw.media) continue;
    const createdAt = Number(raw.createdAt) || now;
    if (now - createdAt >= DAY_MS) continue;
    const id = String(raw.id).slice(0, 120);
    const old = oldById.get(id);
    next.push({
      id,
      createdAt,
      media: String(media.externalizeDataUri(raw.media) || raw.media),
      type: raw.type === 'video' ? 'video' : 'image',
      caption: String(raw.caption || '').slice(0, 100),
      viewers: old && Array.isArray(old.viewers) ? old.viewers.map(cleanHandle).filter(Boolean) : [],
      replies: old && Array.isArray(old.replies) ? cloneJson(old.replies, []).slice(-100) : [],
    });
  }

  rec.moments = next.slice(-3);
  db.save();
  ws.invalidate('xnight', { login: cleanHandle(req.user.login), action: 'moments_saved' });
  return res.json({ success: true, moments: rec.moments.length });
});

router.post('/xnight/moments/view', requireAuth, rateLimit.write(), (req, res) => {
  const owner = helpers.findUserByAnyHandle(req.body && req.body.login);
  if (!owner) return res.status(404).json({ error: 'Пользователь не найден', code: 'not_found' });
  if (String(owner.id) === String(req.user.id)) return res.json({ success: true, changed: false });

  const rec = getRecord(db.get(), owner, true);
  const momentId = String(req.body && req.body.momentId || '');
  const moment = pruneMoments(rec).find((m) => String(m.id) === momentId);
  if (!moment) return res.status(404).json({ error: 'Moment не найден', code: 'not_found' });

  if (!Array.isArray(moment.viewers)) moment.viewers = [];
  const me = cleanHandle(req.user.login);
  const exists = moment.viewers.some((x) => cleanHandle(x) === me);
  if (!exists && me) moment.viewers.push(me);
  db.save();
  return res.json({ success: true, changed: !exists, viewerCount: moment.viewers.length });
});

router.post('/xnight/profile/view', requireAuth, rateLimit.write(), (req, res) => {
  const target = helpers.findUserByAnyHandle(req.body && req.body.login);
  if (!target) return res.status(404).json({ error: 'Пользователь не найден', code: 'not_found' });
  if (String(target.id) === String(req.user.id)) return res.json({ success: true, changed: false });

  const now = Date.now();
  const key = `${req.user.id}:${target.id}`;
  const last = viewDedupe.get(key) || 0;
  if (now - last < VIEW_DEDUPE_MS) {
    const rec = getRecord(db.get(), target, true);
    return res.json({ success: true, changed: false, views: Math.max(0, Number(rec.views) || 0) });
  }

  viewDedupe.set(key, now);
  // Keep this tiny in long-lived processes.
  if (viewDedupe.size > 10000) {
    for (const [k, ts] of viewDedupe) {
      if (now - ts >= VIEW_DEDUPE_MS) viewDedupe.delete(k);
      if (viewDedupe.size <= 8000) break;
    }
  }

  const rec = getRecord(db.get(), target, true);
  rec.views = Math.max(0, Number(rec.views) || 0) + 1;
  db.save();
  return res.json({ success: true, changed: true, views: rec.views });
});

module.exports = router;
