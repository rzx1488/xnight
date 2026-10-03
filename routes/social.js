'use strict';

/**
 * Social graph: profiles, posts, comments, likes, follows, direct messages,
 * notifications, search, reports and channels ("publics").
 *
 * Ownership is enforced from the session, so a client can no longer act on
 * behalf of another account by naming it in the request body.
 */

const express = require('express');
const QRCode = require('qrcode');

const db = require('../lib/db');
const cryptoUtil = require('../lib/crypto');
const helpers = require('../lib/helpers');
const premium = require('../lib/premium');
const roles = require('../lib/roles');
const safe = require('../lib/safe');
const sessions = require('../lib/sessions');
const ws = require('../lib/websocket');
const support = require('../lib/support');
const log = require('../lib/log');
const { requireAuth } = require('../lib/middleware/auth');
const rateLimit = require('../lib/middleware/rateLimit');
const { asyncRoute, badRequest, notFound, forbidden } = require('../lib/middleware/errors');

const router = express.Router();

// Server-rendered QR (profile share cards, etc.) — no external QR service, so
// it works on networks that block third-party hosts. Returns an SVG.
router.get('/qr', async (req, res) => {
  const text = String(req.query.text || req.query.data || '').slice(0, 1024);
  if (!text) return res.status(400).end();
  try {
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    res.set('Content-Type', 'image/svg+xml');
    res.set('Cache-Control', 'public, max-age=86400');
    return res.send(svg);
  } catch (e) {
    return res.status(400).end();
  }
});

const PROTECTED_USER_FIELDS = [
  'isAdmin', 'isBanned', 'isShadowbanned', 'isVerified', 'isRedVerified',
  'hasAdminBadge', 'points', 'password', 'twoFactorCode', 'twoFactorEnabled',
  'secQuestions', 'sessionToken', 'inventory', 'receivedGifts', 'sentGifts',
  'hiddenProfileGiftKeys',
  'followers', 'following', 'previousLogins', 'aliases', 'role',
];

// Fields the owner may change, each with its cleaner. NFT usernames, badges
// and titles are granted by admins only (routes/admin.js), never here.
const PRIVACY_VALUES = ['everyone', 'friends', 'nobody'];
const EDITABLE_USER_FIELDS = {
  name: (v) => safe.text(v, 50).trim(),
  bio: (v) => safe.text(v, 500),
  bannerStyle: (v) => safe.cssBackground(v, null),
  bannerImg: (v) => safe.mediaOrNull(v),
  avatarImg: (v) => safe.mediaOrNull(v),
  pinnedPostId: (v) => (v == null || v === '' ? null : safe.id(v, null)),
  handleColor: (v) => safe.hex(v, null),
  theme: (v) => safe.text(v, 20),
  language: (v) => safe.text(v, 10),
  location: (v) => safe.text(v, 80),
  birthday: (v) => safe.text(v, 20),
  links: (v) => (Array.isArray(v) ? v.slice(0, 10).map((x) => safe.text(typeof x === 'object' && x ? x.url : x, 300)) : []),
  privacy: (v) => {
    const raw = v && typeof v === 'object' ? v : {};
    const out = {};
    for (const k of ['whoCanMessage', 'whoCanSeeOnline', 'whoCanSeeProfile', 'whoCanSendGifts', 'whoCanSeeGifts']) {
      if (PRIVACY_VALUES.includes(raw[k])) out[k] = raw[k];
    }
    for (const k of ['searchable', 'readReceipts']) if (k in raw) out[k] = Boolean(raw[k]);
    return out;
  },
};

function canModerate(user, pub) {
  if (!user || !pub) return false;
  if (user.isAdmin) return true;
  const me = helpers.normHandle(user.login);
  if (helpers.normHandle(pub.ownerHandle) === me) return true;
  const admins = Array.isArray(pub.admins) ? pub.admins : [];
  return admins.some((a) => helpers.normHandle(a) === me);
}

function findPost(postId) {
  return db.get().posts.find((p) => String(p.id) === String(postId)) || null;
}

function ownsPost(user, post) {
  if (!user || !post) return false;
  // Full admins and moderators (staff with the «posts» right) manage any post.
  if (user.isAdmin || roles.can(user, 'posts')) return true;
  const me = helpers.normHandle(user.login);
  if (post.userId != null && user.id != null && post.userId === user.id) return true;
  return helpers.normHandle(post.authorHandle) === me;
}

const PROFILE_GIFT_VISIBILITY_COSMETICS = new Set([
  'vip_badge',
  'gold_border',
  'neon_banner',
  'pro_title',
  'legend_title',
]);

function validProfileGiftVisibilityKeys(user) {
  const valid = new Set();

  if (!user) return valid;

  const received = Array.isArray(user.receivedGifts)
    ? user.receivedGifts
    : [];

  const inventory = Array.isArray(user.inventory)
    ? user.inventory
    : [];

  const existingCounts = Object.create(null);

  for (const gift of received) {
    if (
      gift
      && gift.id != null
      && String(gift.id).trim()
    ) {
      valid.add(
        `gift:${String(gift.id)}`
      );
    }

    const itemId =
      gift && gift.itemId != null
        ? String(gift.itemId)
        : '';

    if (itemId) {
      existingCounts[itemId] =
        (existingCounts[itemId] || 0) + 1;
    }
  }

  const inventoryCounts = Object.create(null);

  for (const rawItemId of inventory) {
    const itemId = String(
      rawItemId == null
        ? ''
        : rawItemId
    );

    if (
      !itemId
      || PROFILE_GIFT_VISIBILITY_COSMETICS.has(itemId)
    ) {
      continue;
    }

    inventoryCounts[itemId] =
      (inventoryCounts[itemId] || 0) + 1;
  }

  for (
    const [itemId, total]
    of Object.entries(inventoryCounts)
  ) {
    const missing = Math.max(
      0,
      total - (existingCounts[itemId] || 0)
    );

    for (
      let index = 0;
      index < missing;
      index += 1
    ) {
      valid.add(
        `inv:${itemId}:${index}`
      );
    }
  }

  return valid;
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
router.post('/update_user', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const user = req.user;
  const incoming = req.body || {};

  const oldLogin = helpers.normHandle(user.login);
  const requestedLogin = helpers.normHandle(incoming.login);
  const renaming = Boolean(requestedLogin) && requestedLogin !== oldLogin;

  if (renaming) {
    if (!helpers.USERNAME_RE.test(requestedLogin)) {
      return badRequest(res, 'Логин: 4-8 символов, только латиница, цифры и подчёркивание', { field: 'login' });
    }
    if (helpers.isHandleTaken(requestedLogin, { ignoreUserLogin: oldLogin })) {
      return badRequest(res, 'Логин уже занят');
    }
  }

  // XNIGHT v1.30 Multi Usernames.
  // The first handle remains the canonical login. Extra handles are aliases.
  /*
   * XNIGHT v1.30.6 — aliases are protected from stale clients.
   *
   * /api/update_user is used by many unrelated profile actions.
   * Old browsers used to send the whole cached user object here,
   * including stale aliases: [].
   *
   * Therefore aliases may change through this endpoint only when
   * the username editor explicitly marks the write.
   */
  const aliasWriteIntent =
    incoming.aliasesWriteIntent === 'profile-editor-v1306';

  const aliasesProvided =
    aliasWriteIntent
    && Object.prototype.hasOwnProperty.call(
      incoming,
      'aliases',
    );

  let requestedAliases = (Array.isArray(user.aliases) ? user.aliases : [])
    .map((value) => helpers.normHandle(value))
    .filter(Boolean);

  if (aliasesProvided) {
    if (!Array.isArray(incoming.aliases)) {
      return badRequest(res, 'Юзернеймы должны быть переданы списком', { field: 'aliases' });
    }

    const primaryHandle = requestedLogin || oldLogin;
    const seenAliases = new Set();
    requestedAliases = [];

    for (const raw of incoming.aliases) {
      const alias = helpers.normHandle(raw);
      if (!alias || alias === primaryHandle || seenAliases.has(alias)) continue;

      if (!helpers.USERNAME_RE.test(alias)) {
        return badRequest(
          res,
          `Юзернейм @${alias}: 4-8 символов, только латиница, цифры и подчёркивание`,
          { field: 'aliases' },
        );
      }

      if (helpers.isHandleTaken(alias, { ignoreUserLogin: oldLogin })) {
        return badRequest(res, `Юзернейм @${alias} уже занят`, { field: 'aliases' });
      }

      seenAliases.add(alias);
      requestedAliases.push(alias);
    }

    // Ordinary accounts may own six public usernames total:
    // one canonical login + up to five aliases. Site admins have no alias limit.
    if (!user.isAdmin && requestedAliases.length > 5) {
      return badRequest(res, 'Можно использовать максимум 6 юзернеймов вместе с основным', { field: 'aliases' });
    }
  }

  // Only whitelisted presentation fields may be written by the owner.
  for (const [field, clean] of Object.entries(EDITABLE_USER_FIELDS)) {
    if (field in incoming) user[field] = clean(incoming[field]);
  }
  if (aliasesProvided) user.aliases = requestedAliases;

  // Profile cosmetics v1.19. These used to live only in browser localStorage.
  // Validate them explicitly rather than adding nested objects to the generic
  // editable-field allowlist.
  const cleanCosmeticHex = (value, fallback) => (
    /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value).toLowerCase() : fallback
  );
  const has = (key) => Object.prototype.hasOwnProperty.call(incoming, key);

  // Premium cosmetics: without Premium the stored values are left alone
  // (they come back when Premium is renewed) and the incoming ones ignored.
  const premiumOn = premium.isActive(user);

  // Free profile details that used to live only in one browser's storage.
  if (has('customStatus')) {
    user.customStatus = String(incoming.customStatus || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 48);
  }
  if (has('mainLink')) {
    const raw = incoming.mainLink && typeof incoming.mainLink === 'object' ? incoming.mainLink : {};
    const url = String(raw.url || '').trim().slice(0, 500);
    user.mainLink = {
      label: String(raw.label || '').trim().slice(0, 32),
      url: /^https?:\/\//i.test(url) ? url : '',
    };
  }
  if (has('socialLinks')) {
    const raw = incoming.socialLinks && typeof incoming.socialLinks === 'object' ? incoming.socialLinks : {};
    user.socialLinks = {};
    for (const k of ['telegram', 'discord', 'github', 'website']) {
      user.socialLinks[k] = String(raw[k] || '').trim().slice(0, 200);
    }
  }
  if (has('bannerSettings')) {
    const raw = incoming.bannerSettings && typeof incoming.bannerSettings === 'object' ? incoming.bannerSettings : {};
    const num = (v, min, max, d) => (Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : d);
    user.bannerSettings = { positionY: num(raw.positionY, 0, 100, 50), dim: num(raw.dim, 0, 70, 0) };
  }
  if (premiumOn && has('profileTheme')) {
    const raw = String(incoming.profileTheme || 'default');
    user.profileTheme = premium.PROFILE_THEMES.includes(raw) ? raw : 'default';
  }

  if (premiumOn && has('nameGradient')) {
    const raw = incoming.nameGradient && typeof incoming.nameGradient === 'object'
      ? incoming.nameGradient
      : {};
    user.nameGradient = {
      enabled: Boolean(raw.enabled),
      start: cleanCosmeticHex(raw.start, '#ec4899'),
      end: cleanCosmeticHex(raw.end, '#8b5cf6'),
    };
  }

  if (premiumOn && has('avatarFrameStyle')) {
    const raw = String(incoming.avatarFrameStyle || 'none');
    user.avatarFrameStyle = ['none', 'soft', 'glow', 'gradient'].includes(raw)
      ? raw
      : 'none';
  }

  if (premiumOn && has('avatarFrameColors')) {
    const raw = incoming.avatarFrameColors && typeof incoming.avatarFrameColors === 'object'
      ? incoming.avatarFrameColors
      : {};
    user.avatarFrameColors = {
      start: cleanCosmeticHex(raw.start, '#ec4899'),
      end: cleanCosmeticHex(raw.end, '#8b5cf6'),
    };
  }

  if (premiumOn && has('avatarGlowIntensity')) {
    const raw = String(incoming.avatarGlowIntensity || 'medium');
    user.avatarGlowIntensity = ['soft', 'medium', 'strong'].includes(raw)
      ? raw
      : 'medium';
  }

  if (premiumOn && has('cosmeticPreset')) {
    const raw = String(incoming.cosmeticPreset || 'custom');
    const allowedPresets = new Set([
      'custom', 'neonPink', 'cyberBlue', 'toxic', 'royal', 'ice', 'mono',
    ]);
    user.cosmeticPreset = allowedPresets.has(raw) ? raw : 'custom';
  }

  // Lower profile surface (the photo/background below the main banner).
  // v26 used to keep this only in browser localStorage, which made it disappear
  // on another phone/browser. Keep a compact validated copy on the account.
  if (Object.prototype.hasOwnProperty.call(incoming, 'profileSurface')) {
    const rawSurface = incoming.profileSurface && typeof incoming.profileSurface === 'object'
      ? incoming.profileSurface
      : {};
    const rawHeader = rawSurface.headerBackground && typeof rawSurface.headerBackground === 'object'
      ? rawSurface.headerBackground
      : {};

    const clampNumber = (value, min, max, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const cleanHex = (value, fallback) => (
      /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback
    );

    const requestedMode = String(rawHeader.mode || 'theme');
    const mode = ['theme', 'custom', 'image'].includes(requestedMode)
      ? requestedMode
      : 'theme';

    const requestedEffect = String(rawHeader.imageEffect || 'none');
    const imageEffect = ['none', 'blur', 'grain', 'vignette', 'cinematic'].includes(requestedEffect)
      ? requestedEffect
      : 'none';

    const imageSource = String(
      rawHeader.imageData || rawHeader.imageUrl || rawHeader.url
      || rawHeader.src || rawHeader.image || ''
    ).trim();
    const safeImage = safe.mediaUrl(imageSource);

    const safeHeader = {
      mode,
      gradient: rawHeader.gradient !== false,
      start: cleanHex(rawHeader.start, '#111318'),
      end: cleanHex(rawHeader.end, '#171922'),
      preset: String(rawHeader.preset || (mode === 'theme' ? 'theme' : 'custom')).slice(0, 40),
      imageData: safeImage,
      imagePositionY: clampNumber(rawHeader.imagePositionY, 0, 100, 50),
      imageDim: clampNumber(rawHeader.imageDim, 0, 75, 28),
      imageEffect,
    };

    // Do not let "image" mode survive without a real image source.
    if (safeHeader.mode === 'image' && !safeHeader.imageData) {
      safeHeader.mode = 'theme';
    }

    // A colour or photo background is Premium; without it only the theme
    // background can be saved, and a stored Premium one is kept for later.
    if (premiumOn || safeHeader.mode === 'theme') {
      const stored = user.profileSurface && user.profileSurface.headerBackground;
      user.profileSurface = {
        headerBackground: !premiumOn && stored && stored.mode !== 'theme' ? stored : safeHeader,
      };
    }
  }

  // Public profile gift arrangement. This field is intentionally handled
  // separately from EDITABLE_USER_FIELDS so arbitrary nested data cannot be
  // written through it. IDs are opaque strings because inventory-only gifts use
  // synthetic client IDs, while received gifts use persisted IDs.
  if (Object.prototype.hasOwnProperty.call(incoming, 'giftDisplayOrder')) {
    const raw = Array.isArray(incoming.giftDisplayOrder) ? incoming.giftDisplayOrder : [];
    const clean = [];
    const seen = new Set();

    for (const value of raw) {
      const id = String(value == null ? '' : value).trim();
      if (!id || id.length > 160 || seen.has(id)) continue;
      seen.add(id);
      clean.push(id);
      if (clean.length >= 2500) break;
    }

    user.giftDisplayOrder = clean;
  }

  // Admins may additionally flip badges on their own record; everything else in
  // PROTECTED_USER_FIELDS is ignored on this endpoint by design.
  if (user.isAdmin) {
    for (const field of ['isVerified', 'isRedVerified', 'hasAdminBadge']) {
      if (field in incoming) user[field] = Boolean(incoming[field]);
    }
  }

  if (!renaming) {
    db.save();
    ws.invalidate('users', { login: helpers.normHandle(user.login), action: 'updated' });
    return res.json({ success: true, user: helpers.sanitizeSelf(user) });
  }

  // ---- rename: cascade the handle through every referencing record ----
  const newLogin = requestedLogin;

  if (!Array.isArray(user.previousLogins)) user.previousLogins = [];
  if (!user.previousLogins.some((p) => helpers.normHandle(p) === oldLogin)) {
    user.previousLogins.push(oldLogin);
  }
  user.login = incoming.login;

  const swap = (value) => (helpers.normHandle(value) === oldLogin ? newLogin : value);

  for (const post of doc.posts) {
    if (helpers.normHandle(post.authorHandle) === oldLogin
      || (post.userId != null && user.id != null && post.userId === user.id)) {
      post.authorHandle = newLogin;
      post.authorName = user.name;
      post.authorAvatar = user.avatarImg;
      post.avatarImg = user.avatarImg;
      post.avatar = String(user.name || 'U').charAt(0).toUpperCase();
      if (user.id != null) post.userId = user.id;
    }
    if (Array.isArray(post.likes)) post.likes = post.likes.map(swap);
    if (Array.isArray(post.views)) post.views = post.views.map(swap);
    if (Array.isArray(post.commentsList)) {
      for (const c of post.commentsList) {
        if (helpers.normHandle(c.authorHandle) === oldLogin
          || (c.userId != null && user.id != null && c.userId === user.id)) {
          c.authorHandle = newLogin;
          c.authorName = user.name;
          if (user.id != null) c.userId = user.id;
        }
        if (Array.isArray(c.likes)) c.likes = c.likes.map(swap);
      }
    }
  }

  for (const other of doc.users) {
    if (Array.isArray(other.followers)) other.followers = other.followers.map(swap);
    if (Array.isArray(other.following)) other.following = other.following.map(swap);
    for (const key of ['receivedGifts', 'sentGifts']) {
      for (const g of other[key] || []) {
        if (helpers.normHandle(g.sender) === oldLogin) g.sender = newLogin;
        if (helpers.normHandle(g.senderLogin) === oldLogin) g.senderLogin = newLogin;
        if (helpers.normHandle(g.recipient) === oldLogin) g.recipient = newLogin;
      }
    }
  }

  for (const n of doc.notifications) {
    if (helpers.normHandle(n.fromUser) === oldLogin) n.fromUser = newLogin;
    if (helpers.normHandle(n.targetUser) === oldLogin) n.targetUser = newLogin;
  }

  for (const m of doc.directMessages) {
    if (helpers.normHandle(m.sender) === oldLogin) m.sender = newLogin;
    if (helpers.normHandle(m.receiver) === oldLogin) m.receiver = newLogin;
    if (helpers.normHandle(m.recipient) === oldLogin) m.recipient = newLogin;
  }

  for (const pub of doc.publics) {
    if (helpers.normHandle(pub.ownerHandle) === oldLogin) pub.ownerHandle = newLogin;
    for (const key of ['members', 'admins', 'banned']) {
      if (Array.isArray(pub[key])) pub[key] = pub[key].map(swap);
    }
  }

  // Keep the caller signed in under the new handle.
  for (const s of doc.sessions) {
    if (s.login === oldLogin) s.login = helpers.normHandle(newLogin);
  }

  db.save();
  ws.invalidate('users', { login: helpers.normHandle(newLogin), oldLogin, action: 'renamed' });
  // A rename cascades through authored posts and channel membership. It is rare,
  // so clients that missed the exact record changes may do one recovery sync.
  ws.invalidate('posts', { all: true, reason: 'user_renamed' });
  ws.invalidate('publics', { all: true, reason: 'user_renamed' });
  log.info(`user renamed: ${oldLogin} -> ${helpers.normHandle(newLogin)}`);

  return res.json({ success: true, user: helpers.sanitizeSelf(user) });
});

/**
 * XNIGHT v1.30.9
 * Hides or reveals one owned gift on the public profile.
 *
 * Ownership comes exclusively from req.user. The client cannot mutate
 * receivedGifts/inventory and cannot hide a gift it does not own.
 */
router.post('/profile/gifts/visibility', requireAuth, rateLimit.write(), (req, res) => {
  const user = req.user;

  const key = String(
    req.body && req.body.key || ''
  ).trim();

  const hidden = Boolean(
    req.body && req.body.hidden
  );

  if (
    !key
    || key.length > 240
  ) {
    return badRequest(
      res,
      'Некорректный идентификатор подарка',
    );
  }

  const validKeys =
    validProfileGiftVisibilityKeys(user);

  if (!validKeys.has(key)) {
    return notFound(
      res,
      'Подарок не найден в вашем профиле',
    );
  }

  const current =
    Array.isArray(user.hiddenProfileGiftKeys)
      ? user.hiddenProfileGiftKeys
      : [];

  // Also prune stale visibility records left by transferred/deleted gifts.
  const next = new Set(
    current
      .map((value) => String(value || '').trim())
      .filter(
        (value) =>
          value
          && validKeys.has(value)
      ),
  );

  if (hidden) {
    next.add(key);
  } else {
    next.delete(key);
  }

  user.hiddenProfileGiftKeys =
    Array.from(next).slice(0, 2500);

  db.save();

  ws.invalidate('users', {
    login: helpers.normHandle(user.login),
    action: hidden
      ? 'gift_hidden'
      : 'gift_revealed',
  });

  return res.json({
    success: true,
    key,
    hidden,
    hiddenProfileGiftKeys:
      user.hiddenProfileGiftKeys,
    user: helpers.sanitizeSelf(user),
  });
});

/**
 * True when a post/message carries something worth storing.
 *
 * The front-end sends `image` and `video` (base64), not `imageData`; an
 * image-only post has an empty `text`, so checking the wrong field names
 * rejected every attachment with 400.
 */
function hasAttachment(obj) {
  return Boolean(
    obj.image
    || obj.video
    || obj.imageData
    || obj.videoData
    || obj.gift
    || obj.sticker
    || obj.voice
    || obj.audio
    || obj.file
    || (Array.isArray(obj.attachments) && obj.attachments.length > 0)
    || (Array.isArray(obj.pollOptions) && obj.pollOptions.length > 0),
  );
}

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------
router.post('/posts', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const body = req.body || {};

  // Only content comes from the client: text and media. Likes, views,
  // comments and authorship are the server's.
  const text = safe.text(body.text, 5000).trim();
  const image = safe.mediaOrNull(body.image);
  const video = safe.mediaOrNull(body.video);
  if (!text && !image && !video) {
    return badRequest(res, 'Пост не может быть пустым');
  }

  // Optional poll: the post text is the question, 2–6 answers.
  let poll = null;
  if (body.poll && Array.isArray(body.poll.options)) {
    const options = body.poll.options
      .map((o) => safe.text(typeof o === 'string' ? o : o && o.text, 80).trim())
      .filter(Boolean)
      .slice(0, 6);
    if (options.length < 2) return badRequest(res, 'В опросе нужно минимум два варианта');
    if (!text) return badRequest(res, 'Напишите вопрос для опроса');
    poll = { options: options.map((t) => ({ text: t })), counts: options.map(() => 0), total: 0 };
  }

  let publicId = null;
  if (body.publicId != null && body.publicId !== '') {
    const pub = (doc.publics || []).find((p) => String(p.id) === String(body.publicId));
    if (!pub) return notFound(res, 'Паблик не найден');
    if (!canModerate(req.user, pub)) return forbidden(res, 'Публиковать в паблике могут только его админы');
    publicId = pub.id;
  }

  const wantedId = Number(body.id);
  const id = Number.isSafeInteger(wantedId) && wantedId > 0
    && !doc.posts.some((p) => String(p.id) === String(wantedId)) ? wantedId : Date.now();
  const now = Date.now();
  const post = {
    id,
    text,
    image,
    video,
    ...(publicId != null ? { publicId } : {}),
    // Authorship always comes from the session.
    authorHandle: req.user.login,
    authorName: req.user.name || req.user.login,
    authorAvatar: req.user.avatarImg || null,
    avatarImg: req.user.avatarImg || null,
    avatar: String(req.user.name || 'U').charAt(0).toUpperCase(),
    userId: req.user.id,
    likes: [],
    comments: 0,
    commentsList: [],
    views: [helpers.normHandle(req.user.login)],
    ...(poll ? { poll } : {}),
    timestamp: now,
    createdAt: new Date(now).toISOString(),
  };

  doc.posts.unshift(post);
  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'created' });

  return res.json({ success: true, post });
});

router.post('/delete_post', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const post = findPost(req.body.postId);
  if (!post) return notFound(res, 'Пост не найден');
  if (!ownsPost(req.user, post)) return forbidden(res, 'Можно удалять только свои посты');

  doc.posts = doc.posts.filter((p) => String(p.id) !== String(req.body.postId));
  db.save();
  ws.invalidate('posts', { postId: String(req.body.postId), action: 'deleted' });
  return res.json({ success: true });
});

// Edit a post's text (author, or staff with the posts right).
router.post('/edit_post', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.body.postId);
  if (!post) return notFound(res, 'Пост не найден');
  if (!ownsPost(req.user, post)) return forbidden(res, 'Можно редактировать только свои посты');
  const text = safe.text(req.body.text, 5000).trim();
  if (!text && !post.image && !post.video) return badRequest(res, 'Пост не может быть пустым');
  post.text = text;
  post.editedAt = Date.now();
  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'updated' });
  return res.json({ success: true, post: { id: post.id, text: post.text, editedAt: post.editedAt } });
});

// Block / unblock a user: no DMs or calls either way, and the client hides
// each other's content. Mutual and reversible.
router.post('/block', requireAuth, rateLimit.write(), (req, res) => {
  const me = req.user;
  const target = helpers.normHandle(req.body.login);
  if (!target || target === helpers.normHandle(me.login)) return badRequest(res, 'Некорректный пользователь');
  if (!helpers.findUserByLogin(target)) return notFound(res, 'Пользователь не найден');
  if (!Array.isArray(me.blocked)) me.blocked = [];
  if (!me.blocked.map(helpers.normHandle).includes(target)) me.blocked.push(target);
  db.save();
  return res.json({ success: true, blocked: me.blocked });
});

router.post('/unblock', requireAuth, rateLimit.write(), (req, res) => {
  const me = req.user;
  const target = helpers.normHandle(req.body.login);
  me.blocked = (Array.isArray(me.blocked) ? me.blocked : []).filter((l) => helpers.normHandle(l) !== target);
  db.save();
  return res.json({ success: true, blocked: me.blocked });
});

router.post('/like', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.body.postId);
  if (!post) return notFound(res, 'Пост не найден');

  const me = helpers.normHandle(req.user.login);
  if (!Array.isArray(post.likes)) post.likes = [];

  const idx = post.likes.findIndex((l) => helpers.normHandle(l) === me);
  const liked = idx === -1;
  if (liked) post.likes.push(me);
  else post.likes.splice(idx, 1);

  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'liked' });
  return res.json({ success: true, liked, likes: post.likes.length });
});

// Repost: shows the post on the reposter's profile; toggles like a like.
router.post('/repost', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.body.postId);
  if (!post) return notFound(res, 'Пост не найден');

  const me = helpers.normHandle(req.user.login);
  if (helpers.normHandle(post.authorHandle) === me) {
    return badRequest(res, 'Нельзя репостнуть свою публикацию');
  }
  if (!Array.isArray(post.reposts)) post.reposts = [];
  if (!post.repostedAt || typeof post.repostedAt !== 'object') post.repostedAt = {};

  const idx = post.reposts.findIndex((h) => helpers.normHandle(h) === me);
  const reposted = idx === -1;
  if (reposted) {
    post.reposts.push(me);
    post.repostedAt[me] = Date.now();
  } else {
    post.reposts.splice(idx, 1);
    delete post.repostedAt[me];
  }

  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'reposted' });
  return res.json({ success: true, reposted, reposts: post.reposts.length });
});

router.post('/comment', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.body.postId);
  if (!post) return notFound(res, 'Пост не найден');

  const incoming = req.body.comment || {};
  const text = safe.text(incoming.text, 2000).trim();
  if (!text) return badRequest(res, 'Комментарий не может быть пустым');

  const comment = {
    id: safe.id(incoming.id, null) || Date.now(),
    text,
    authorHandle: req.user.login,
    authorName: req.user.name || req.user.login,
    authorAvatar: req.user.avatarImg || null,
    userId: req.user.id,
    likes: [],
    timestamp: Date.now(),
    createdAt: new Date().toISOString(),
  };

  if (!Array.isArray(post.commentsList)) post.commentsList = [];
  post.commentsList.push(comment);
  post.comments = post.commentsList.length;

  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'commented' });
  return res.json({ success: true, comment });
});

router.post('/delete_comment', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.body.postId);
  if (!post || !Array.isArray(post.commentsList)) return notFound(res, 'Комментарий не найден');

  const commentId = String(req.body.commentId || '');
  const comment = post.commentsList.find((c) => String(c.id) === commentId);
  if (!comment) return notFound(res, 'Комментарий не найден');

  const me = helpers.normHandle(req.user.login);
  const isCommentAuthor = helpers.normHandle(comment.authorHandle) === me;
  // The post author may moderate their own thread.
  if (!isCommentAuthor && !ownsPost(req.user, post)) {
    return forbidden(res, 'Можно удалять только свои комментарии');
  }

  post.commentsList = post.commentsList.filter((c) => String(c.id) !== commentId);
  post.comments = post.commentsList.length;

  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'comment_deleted' });
  return res.json({ success: true });
});

router.post('/comment_like', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.body.postId);
  if (!post || !Array.isArray(post.commentsList)) return notFound(res, 'Комментарий не найден');

  const comment = post.commentsList.find((c) => String(c.id) === String(req.body.commentId));
  if (!comment) return notFound(res, 'Комментарий не найден');

  const me = helpers.normHandle(req.user.login);
  if (!Array.isArray(comment.likes)) comment.likes = [];

  const idx = comment.likes.findIndex((l) => helpers.normHandle(l) === me);
  const liked = idx === -1;
  if (liked) comment.likes.push(me);
  else comment.likes.splice(idx, 1);

  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'comment_liked' });
  return res.json({ success: true, liked, likes: comment.likes.length });
});

router.post('/record_post_view', requireAuth, (req, res) => {
  const post = findPost(req.body.postId);
  if (!post) return res.json({ success: true, viewsCount: 0 });

  const me = helpers.normHandle(req.user.login);
  if (!Array.isArray(post.views)) post.views = [];

  if (!post.views.some((v) => helpers.normHandle(v) === me)) {
    post.views.push(me);
    db.save();
  }

  return res.json({ success: true, viewsCount: post.views.length });
});

// ---------------------------------------------------------------------------
// Follows
// ---------------------------------------------------------------------------
router.post('/follow', requireAuth, rateLimit.write(), (req, res) => {
  const me = req.user;
  const meLogin = helpers.normHandle(me.login);
  const targetLogin = helpers.normHandle(req.body.targetLogin);

  if (!targetLogin || targetLogin === meLogin) {
    return badRequest(res, 'Нельзя подписаться на себя');
  }

  const target = helpers.findUserByLogin(targetLogin);
  if (!target) return notFound(res, 'Пользователь не найден');

  if (!Array.isArray(me.following)) me.following = [];
  if (!Array.isArray(target.followers)) target.followers = [];

  const idx = me.following.findIndex((f) => helpers.normHandle(f) === targetLogin);
  const following = idx === -1;

  if (following) {
    me.following.push(targetLogin);
    if (!target.followers.some((f) => helpers.normHandle(f) === meLogin)) {
      target.followers.push(meLogin);
    }
  } else {
    me.following.splice(idx, 1);
    target.followers = target.followers.filter((f) => helpers.normHandle(f) !== meLogin);
  }

  db.save();
  ws.invalidate('users', { logins: [meLogin, targetLogin], action: 'follow_changed' });
  return res.json({ success: true, following, followers: target.followers.length });
});

// ---------------------------------------------------------------------------
// Direct messages
// ---------------------------------------------------------------------------
// Anonymous callers get an empty list rather than a 401: the front-end polls
// this endpoint on a timer that also runs on the login screen, and a rejection
// there is not an error condition.
router.get('/direct_messages', (req, res) => {
  if (!req.user) return res.json([]);

  const doc = db.get();
  const me = helpers.normHandle(req.user.login);
  const mine = req.user.isAdmin
    ? doc.directMessages
    : doc.directMessages.filter((m) => helpers.isPartyToMessage(m, me));
  res.json(mine);
});

router.post('/send_message', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const incoming = req.body || {};

  const receiver = helpers.normHandle(incoming.receiver || incoming.recipient);
  if (!receiver) return badRequest(res, 'Укажите получателя');
  // Text and an image only; DM images stay private data: URIs.
  const msgText = safe.text(incoming.text, 4000);
  const msgImage = safe.mediaOrNull(incoming.image, { allowData: true, externalize: false });
  // Voice messages: an audio data: URI kept private inline, like DM images.
  const msgAudio = safe.mediaOrNull(incoming.audio, { allowData: true, externalize: false });
  const voiceMs = helpers.toInt(incoming.audioMs, 0);
  if (!msgText.trim() && !msgImage && !msgAudio) {
    return badRequest(res, 'Сообщение не может быть пустым');
  }
  const targetUser = helpers.findUserByLogin(receiver);
  if (!targetUser) return notFound(res, 'Получатель не найден');

  const sender = req.user;
  const sBlocked = Array.isArray(sender.blocked) ? sender.blocked.map(helpers.normHandle) : [];
  const tBlocked = Array.isArray(targetUser.blocked) ? targetUser.blocked.map(helpers.normHandle) : [];
  if (sBlocked.includes(receiver)) return forbidden(res, 'Вы заблокировали этого пользователя');
  if (tBlocked.includes(helpers.normHandle(sender.login))) return forbidden(res, 'Пользователь вас заблокировал');
  if (!sender.isAdmin && helpers.normHandle(sender.login) !== receiver) {
    const privacy = helpers.getUserPrivacy(targetUser);
    if (privacy.whoCanMessage === 'nobody') {
      return forbidden(res, 'Пользователь ограничил круг лиц, которые могут писать ему сообщения');
    }
    if (privacy.whoCanMessage === 'friends' && !helpers.areFriends(sender, targetUser)) {
      return forbidden(res, 'Писать этому пользователю могут только друзья');
    }
  }

  const message = {
    id: safe.id(incoming.id, null) || `m_${Date.now()}_${cryptoUtil.randomHex(4)}`,
    sender: req.user.login, // never trust a client-supplied sender
    receiver,
    text: msgText,
    image: msgImage,
    ...(msgAudio ? { audio: msgAudio, audioMs: Math.min(voiceMs, 5 * 60 * 1000) } : {}),
    timestamp: Date.now(),
    createdAt: new Date().toISOString(),
    read: false,
  };
  // The client picks the id (so its optimistic copy matches); a clash with
  // someone else's message gets a fresh one.
  const clash = doc.directMessages.find((m) => String(m.id) === String(message.id));
  if (clash && helpers.normHandle(clash.sender) !== helpers.normHandle(req.user.login)) {
    message.id = `m_${Date.now()}_${cryptoUtil.randomHex(4)}`;
  }

  let inserted = false;
  if (!doc.directMessages.some((m) => String(m.id) === String(message.id))) {
    doc.directMessages.push(message);
    db.save();
    inserted = true;
  }

  // A message to @support (re)opens the sender's ticket for the staff queue.
  if (inserted && helpers.normHandle(receiver) === support.SUPPORT_LOGIN) {
    try { support.reopenOnUserMessage(helpers.normHandle(message.sender)); } catch (e) { /* ignore */ }
  }
  ws.deliverDirectMessage(message);
  if (inserted) {
    ws.invalidate('directMessages', { participants: [helpers.normHandle(message.sender), receiver], action: 'created' }, {
      logins: [message.sender, receiver],
    });
  }
  return res.json({ success: true, message });
});

router.post('/mark_messages_read', requireAuth, (req, res) => {
  const doc = db.get();
  const me = helpers.normHandle(req.user.login);
  const sender = req.body.sender ? helpers.normHandle(req.body.sender) : null;
  const markAll = Boolean(req.body.all || req.body.markAll || sender === 'all' || !sender);

  let updated = false;
  for (const m of doc.directMessages) {
    if (helpers.normHandle(m.receiver) === me && !m.read) {
      if (markAll || (sender && helpers.normHandle(m.sender) === sender)) {
        m.read = true;
        updated = true;
      }
    }
  }
  if (updated) db.save();

  const myPrivacy = helpers.getUserPrivacy(req.user);
  if (sender && sender !== 'all' && myPrivacy.readReceipts !== false) {
    ws.deliverMessagesRead(sender, me);
  }
  if (updated) {
    ws.invalidate('directMessages', { participants: [sender, me].filter(Boolean), action: 'read' }, {
      logins: [sender, me].filter(Boolean),
    });
  }
  return res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Presence
// ---------------------------------------------------------------------------
router.post('/heartbeat', requireAuth, (req, res) => {
  ws.recordOnline(req.user.login);
  res.json({ success: true });
});

// Reached through navigator.sendBeacon on unload, which cannot set headers;
// the token is therefore read from the body by lib/middleware/auth.js.
router.post('/heartbeat_offline', (req, res) => {
  // Other tabs of the same account may still be open.
  if (req.user && ws.socketCount(req.user.login) <= 1) ws.recordOffline(req.user.login);
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
// Notifications the client may ask for. Each one is checked against what
// actually happened (the post exists, the sender follows the target, a message
// was sent), carries no free text and gets a server id — the renderer builds
// the wording from `type`, so nothing here can impersonate the site.
const CLIENT_NOTIFICATION_TYPES = ['like', 'comment', 'follow', 'message'];
const NOTIFICATIONS_PER_USER = 100;

router.post('/notification', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const incoming = req.body.notification;
  if (!incoming || typeof incoming !== 'object') return badRequest(res, 'Пустое уведомление');

  const type = String(incoming.type || '');
  if (!CLIENT_NOTIFICATION_TYPES.includes(type)) return badRequest(res, 'Неизвестный тип уведомления');
  const me = helpers.normHandle(req.user.login);
  const target = helpers.normHandle(incoming.targetUser);
  const targetUser = target ? helpers.findUserByLogin(target) : null;
  if (!targetUser || target === me) return badRequest(res, 'Неверный получатель');

  let postId = null;
  if (type === 'like' || type === 'comment') {
    const post = findPost(incoming.postId);
    if (!post) return notFound(res, 'Пост не найден');
    postId = post.id;
    const comments = Array.isArray(post.commentsList) ? post.commentsList : [];
    const byTarget = helpers.normHandle(post.authorHandle) === target
      || comments.some((c) => helpers.normHandle(c.authorHandle) === target);
    const didIt = type === 'comment'
      ? comments.some((c) => helpers.normHandle(c.authorHandle) === me)
      : (Array.isArray(post.likes) ? post.likes : []).map(helpers.normHandle).includes(me)
        || comments.some((c) => (Array.isArray(c.likes) ? c.likes : []).map(helpers.normHandle).includes(me));
    if (!byTarget || !didIt) return badRequest(res, 'Уведомление не подтверждено');
  } else if (type === 'follow') {
    const following = (Array.isArray(req.user.following) ? req.user.following : []).map(helpers.normHandle);
    if (!following.includes(target)) return badRequest(res, 'Уведомление не подтверждено');
  } else if (type === 'message') {
    const sent = doc.directMessages.some((m) => helpers.normHandle(m.sender) === me
      && helpers.normHandle(m.receiver || m.recipient) === target);
    if (!sent) return badRequest(res, 'Уведомление не подтверждено');
  }

  const now = Date.now();
  const duplicate = doc.notifications.some((n) => n.type === type
    && helpers.normHandle(n.fromUser) === me && helpers.normHandle(n.targetUser) === target
    && String(n.postId || '') === String(postId || '') && now - Number(n.timestamp || 0) < 10000);
  if (duplicate) return res.json({ success: true, duplicate: true });

  const notification = {
    id: safe.id(incoming.id, null) || `n_${now}_${cryptoUtil.randomHex(3)}`,
    type,
    fromUser: me, // the sender is the authenticated account
    targetUser: target,
    postId,
    timestamp: now,
    createdAt: new Date(now).toISOString(),
  };
  if (doc.notifications.some((n) => String(n.id) === String(notification.id))) {
    notification.id = `n_${now}_${cryptoUtil.randomHex(3)}`;
  }

  // Keep the newest NOTIFICATIONS_PER_USER per recipient (one spammer can no
  // longer push everyone else's notifications out of a site-wide cap).
  doc.notifications.unshift(notification);
  let kept = 0;
  doc.notifications = doc.notifications.filter((n) => {
    if (helpers.normHandle(n.targetUser) !== target) return true;
    kept += 1;
    return kept <= NOTIFICATIONS_PER_USER;
  });
  db.save();

  ws.sendToLogins([target], { type: 'notification', notification });
  ws.invalidate('notifications', { target, action: 'created' }, { logins: [target] });

  return res.json({ success: true, notification });
});

// "Очистить все": the viewer's notifications are deleted on the server, so a
// reload no longer brings them back from /api/db.
router.post('/notifications/clear', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const me = helpers.normHandle(req.user.login);
  const before = doc.notifications.length;
  doc.notifications = doc.notifications.filter((n) => helpers.normHandle(n && n.targetUser) !== me);
  const removed = before - doc.notifications.length;
  if (removed) {
    db.save();
    ws.invalidate('notifications', { target: me, action: 'cleared' }, { logins: [me] });
  }
  return res.json({ success: true, removed });
});

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
router.post('/search_unified', (req, res) => {
  const query = helpers.normHandle(req.body.query);
  if (!query) return res.json({ users: [], publics: [], posts: [] });

  const doc = db.get();
  const viewer = req.user;

  const users = doc.users
    .filter((u) => {
      if (u.isShadowbanned && !(viewer && viewer.isAdmin)) return false;
      const privacy = helpers.getUserPrivacy(u);
      const isSelf = viewer && helpers.normHandle(viewer.login) === helpers.normHandle(u.login);
      const isAdmin = viewer && viewer.isAdmin;
      const login = helpers.normHandle(u.login);

      const aliases = (Array.isArray(u.aliases) ? u.aliases : [])
        .map((a) => helpers.normHandle(a))
        .filter(Boolean);

      if (privacy.searchable === false && !isSelf && !isAdmin) {
        if (login !== query && !aliases.includes(query)) return false;
      }

      const name = String(u.name || '').toLowerCase();
      const nfts = (Array.isArray(u.nftUsernames) ? u.nftUsernames : [])
        .map((n) => (n && typeof n === 'object' ? helpers.normHandle(n.name) : helpers.normHandle(n)));
      return login.includes(query)
        || aliases.some((a) => a.includes(query))
        || name.includes(query)
        || nfts.some((n) => n.includes(query));
    })
    .slice(0, 15)
    .map((u) => helpers.sanitizeUser(u, viewer));

  const publics = doc.publics
    .filter((p) => {
      const slug = helpers.normHandle(p.slug || p.handle);
      const name = String(p.name || '').toLowerCase();
      const desc = String(p.description || '').toLowerCase();
      return slug.includes(query) || name.includes(query) || desc.includes(query);
    })
    .slice(0, 15);

  const posts = doc.posts
    .filter((p) => {
      const text = String(p.text || '').toLowerCase();
      const author = helpers.normHandle(p.authorHandle);
      const name = String(p.authorName || '').toLowerCase();
      return text.includes(query) || author.includes(query) || name.includes(query);
    })
    .slice(0, 30);

  return res.json({ users, publics, posts });
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
router.post('/report', requireAuth, rateLimit.write(), (req, res) => {
  helpers.addReport({
    reporter: req.user.login,
    targetType: req.body.targetType,
    targetId: req.body.targetId,
    reason: req.body.reason,
  });
  res.json({ success: true, message: 'Жалоба отправлена на рассмотрение модераторам' });
});

// ---------------------------------------------------------------------------
// Channels ("publics")
// ---------------------------------------------------------------------------
router.post('/create_public', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const incoming = req.body.public || req.body || {};
  const slug = helpers.normHandle(incoming.slug || incoming.handle);

  if (!slug) return badRequest(res, 'Укажите адрес канала');
  if (!helpers.USERNAME_RE.test(slug)) {
    return badRequest(res, 'Адрес канала: 4-8 символов, латиница, цифры и подчёркивание');
  }
  if (helpers.isHandleTaken(slug)) {
    return badRequest(res, 'Хэндл паблика уже занят другим пользователем или каналом');
  }

  const owner = helpers.normHandle(req.user.login);
  // One channel per person, three with Premium (site admins may run more).
  if (!req.user.isAdmin) {
    const limit = premium.isActive(req.user) ? 3 : 1;
    const owned = (doc.publics || []).filter((p) => helpers.normHandle(p.ownerHandle) === owner);
    if (owned.length >= limit) {
      return badRequest(
        res,
        limit > 1
          ? `С Premium можно владеть ${limit} пабликами — у вас уже ${owned.length}.`
          : `У вас уже есть паблик @${owned[0].slug}. Владеть можно одним пабликом, с Premium — тремя.`,
        { code: 'public_limit', limit },
      );
    }
  }
  const wantedId = Number(incoming.id);
  const pub = {
    id: Number.isSafeInteger(wantedId) && wantedId > 0
      && !doc.publics.some((p) => String(p.id) === String(wantedId)) ? wantedId : Date.now(),
    name: safe.text(incoming.name, 60).trim() || slug,
    description: safe.text(incoming.description, 1000),
    avatarImg: safe.mediaOrNull(incoming.avatarImg),
    bannerImg: safe.mediaOrNull(incoming.bannerImg),
    bannerStyle: safe.cssBackground(incoming.bannerStyle, 'linear-gradient(135deg, #1d9bf0, #0044ff)'),
    slug,
    ownerHandle: owner, // ownership always comes from the session
    members: [owner],
    admins: [owner],
    banned: [],
    createdAt: new Date().toISOString(),
  };

  doc.publics.unshift(pub);
  db.save();
  ws.invalidate('publics', { publicId: String(pub.id), action: 'created' });
  return res.json({ success: true, public: pub });
});

router.post('/update_public', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const id = String(req.body.id || req.body.publicId || '');
  const pub = doc.publics.find((p) => String(p.id) === id);

  if (!pub) return notFound(res, 'Паблик не найден');
  if (!canModerate(req.user, pub)) return forbidden(res, 'Недостаточно прав для этого канала');

  const b = req.body || {};
  if ('name' in b && safe.text(b.name, 60).trim()) pub.name = safe.text(b.name, 60).trim();
  if ('description' in b) pub.description = safe.text(b.description, 1000).trim();
  if ('avatarImg' in b) pub.avatarImg = safe.mediaOrNull(b.avatarImg);
  if ('bannerImg' in b) pub.bannerImg = safe.mediaOrNull(b.bannerImg);
  if ('bannerStyle' in b) {
    pub.bannerStyle = safe.cssBackground(b.bannerStyle, 'linear-gradient(135deg, #1d9bf0, #0044ff)');
  }
  // Only the owner (or a site admin) may rewrite the admin list.
  const isOwner = helpers.normHandle(pub.ownerHandle) === helpers.normHandle(req.user.login);
  if (Array.isArray(b.admins) && (isOwner || req.user.isAdmin)) {
    pub.admins = b.admins.map((a) => helpers.normHandle(a)).filter(Boolean);
  }

  db.save();
  ws.invalidate('publics', { publicId: String(pub.id), action: 'updated' });
  return res.json({ success: true, public: pub });
});

router.post('/delete_public', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const id = String(req.body.publicId || req.body.id || '');
  const pub = doc.publics.find((p) => String(p.id) === id);

  if (!pub) return notFound(res, 'Паблик не найден');

  const isOwner = helpers.normHandle(pub.ownerHandle) === helpers.normHandle(req.user.login);
  if (!isOwner && !req.user.isAdmin) {
    return forbidden(res, 'Удалить канал может только владелец');
  }

  doc.publics = doc.publics.filter((p) => String(p.id) !== id);
  db.save();
  ws.invalidate('publics', { publicId: id, action: 'deleted' });
  return res.json({ success: true });
});

router.post('/public_subscribe', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const id = String(req.body.publicId || '');
  const pub = doc.publics.find((p) => String(p.id) === id);
  if (!pub) return notFound(res, 'Паблик не найден');

  const me = helpers.normHandle(req.user.login);
  if (!Array.isArray(pub.members)) pub.members = [];
  if (!Array.isArray(pub.banned)) pub.banned = [];

  if (pub.banned.some((b) => helpers.normHandle(b) === me)) {
    return forbidden(res, 'Вы заблокированы в этом паблике');
  }

  const idx = pub.members.findIndex((m) => helpers.normHandle(m) === me);
  const subscribed = idx === -1;
  if (subscribed) pub.members.push(me);
  else pub.members.splice(idx, 1);

  db.save();
  ws.invalidate('publics', { publicId: String(pub.id), action: 'members_changed' });
  return res.json({ success: true, subscribed, members: pub.members.length });
});

router.post('/public_admin', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const pub = doc.publics.find((p) => String(p.id) === String(req.body.publicId || ''));
  if (!pub) return notFound(res, 'Паблик не найден');

  const isOwner = helpers.normHandle(pub.ownerHandle) === helpers.normHandle(req.user.login);
  if (!isOwner && !req.user.isAdmin) {
    return forbidden(res, 'Назначать администраторов может только владелец');
  }

  const target = helpers.normHandle(req.body.targetHandle);
  if (!target) return badRequest(res, 'Укажите пользователя');

  if (!Array.isArray(pub.admins)) pub.admins = [];
  const idx = pub.admins.findIndex((a) => helpers.normHandle(a) === target);
  const granted = idx === -1;
  if (granted) pub.admins.push(target);
  else pub.admins.splice(idx, 1);

  db.save();
  ws.invalidate('publics', { publicId: String(pub.id), action: 'admins_changed' });
  return res.json({ success: true, granted });
});

router.post('/public_ban', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const pub = doc.publics.find((p) => String(p.id) === String(req.body.publicId || ''));
  if (!pub) return notFound(res, 'Паблик не найден');
  if (!canModerate(req.user, pub)) return forbidden(res, 'Недостаточно прав для этого канала');

  const target = helpers.normHandle(req.body.targetHandle);
  if (!target) return badRequest(res, 'Укажите пользователя');
  if (target === helpers.normHandle(pub.ownerHandle)) {
    return badRequest(res, 'Нельзя заблокировать владельца канала');
  }

  if (!Array.isArray(pub.banned)) pub.banned = [];
  if (!Array.isArray(pub.members)) pub.members = [];

  const idx = pub.banned.findIndex((b) => helpers.normHandle(b) === target);
  const banned = idx === -1;
  if (banned) {
    pub.banned.push(target);
    pub.members = pub.members.filter((m) => helpers.normHandle(m) !== target);
    pub.admins = (pub.admins || []).filter((a) => helpers.normHandle(a) !== target);
  } else {
    pub.banned.splice(idx, 1);
  }

  db.save();
  ws.invalidate('publics', { publicId: String(pub.id), action: 'ban_changed' });
  return res.json({ success: true, banned });
});

module.exports = router;
