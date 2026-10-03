'use strict';

/**
 * Domain helpers shared by the route modules: response sanitising, handle
 * lookups, audit logging and small parsing utilities.
 */

const config = require('./config');
const db = require('./db');

const USERNAME_RE = /^[A-Za-z0-9_]{4,8}$/;
const PASSWORD_STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9_]).{8,}$/;
const AUDIT_LOG_LIMIT = 500;
const REPORTS_LIMIT = 500;

// Fields that must never reach a client.
const SECRET_USER_FIELDS = ['password', 'twoFactorCode', 'secQuestions', 'sessionToken', 'loginHistory', 'blocked'];

function normHandle(value) {
  return String(value == null ? '' : value).trim().toLowerCase().replace(/@/g, '');
}

function normLogin(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

function toInt(value, fallback = 0) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

const DEFAULT_PRIVACY = {
  whoCanMessage: 'everyone',
  whoCanSeeOnline: 'everyone',
  whoCanSeeProfile: 'everyone',
  whoCanSendGifts: 'everyone',
  whoCanSeeGifts: 'everyone',
  searchable: true,
  readReceipts: true,
};

function getUserPrivacy(user) {
  return { ...DEFAULT_PRIVACY, ...(user && user.privacy ? user.privacy : {}) };
}

const PRESENCE_MODES = ['online', 'afk', 'dnd', 'invisible'];

/** Presence mode the owner picked in the profile editor (stored in the v13 profile bucket). */
function presenceModeOf(user) {
  if (!user) return 'online';
  try {
    const store = db.get().xnightProfiles || {};
    const rec = store[String(user.id != null ? user.id : normHandle(user.login))];
    const mode = rec && rec.buckets && rec.buckets.v13 && rec.buckets.v13.presenceMode;
    return PRESENCE_MODES.includes(mode) ? mode : 'online';
  } catch (e) {
    return 'online';
  }
}

/** Whether `viewer` may see `user`'s online status / last seen time. */
function canSeeOnline(user, viewer) {
  if (!user) return false;
  if (viewer && (viewer.isAdmin || normHandle(viewer.login) === normHandle(user.login))) return true;
  if (presenceModeOf(user) === 'invisible') return false;
  const who = getUserPrivacy(user).whoCanSeeOnline;
  if (who === 'nobody') return false;
  if (who === 'friends') return areFriends(user, viewer);
  return true;
}

const LOGIN_HISTORY_MAX = 30;

/** Remembers a successful sign-in on the account (admins see it in the panel). */
function recordLogin(user, req, method) {
  if (!user) return;
  if (!Array.isArray(user.loginHistory)) user.loginHistory = [];
  user.loginHistory.unshift({
    at: Date.now(),
    method: String(method || 'password').slice(0, 20),
    ip: String((req && req.ip) || '').slice(0, 64),
    userAgent: String((req && req.get && req.get('user-agent')) || '').slice(0, 300),
  });
  if (user.loginHistory.length > LOGIN_HISTORY_MAX) user.loginHistory.length = LOGIN_HISTORY_MAX;
  db.save();
}

function areFriends(userA, userB) {
  if (!userA || !userB) return false;
  const aLogin = normHandle(userA.login);
  const bLogin = normHandle(userB.login);
  if (!aLogin || !bLogin) return false;
  if (aLogin === bLogin) return true;
  const aFollowing = Array.isArray(userA.following) ? userA.following.map(normHandle) : [];
  const bFollowing = Array.isArray(userB.following) ? userB.following.map(normHandle) : [];
  return aFollowing.includes(bLogin) && bFollowing.includes(aLogin);
}

// ---------------------------------------------------------------------------
// Sanitising
// ---------------------------------------------------------------------------

/**
 * Removes secrets from a user record.
 *
 * `secQuestions` holds the answers, so only the question text is exposed, and
 * only to the account owner. Foreign e-mail addresses are hidden unless the
 * viewer owns the record or is an administrator.
 */
const PROFILE_GIFT_VISIBILITY_COSMETICS = new Set([
  'vip_badge',
  'gold_border',
  'neon_banner',
  'pro_title',
  'legend_title',
]);

function getHiddenProfileGiftKeys(user) {
  const source = Array.isArray(user && user.hiddenProfileGiftKeys)
    ? user.hiddenProfileGiftKeys
    : [];

  return new Set(
    source
      .map((value) => String(value == null ? '' : value).trim())
      .filter(Boolean),
  );
}

/**
 * Removes profile-hidden gifts from a foreign/public user representation.
 *
 * receivedGifts and inventory must be filtered together. Otherwise a hidden
 * received gift would immediately reappear client-side as an inventory-only
 * synthetic gift during profile reconciliation.
 */
function applyHiddenProfileGifts(user, copy) {
  const hidden = getHiddenProfileGiftKeys(user);

  // Never expose the owner's private visibility list to other accounts.
  delete copy.hiddenProfileGiftKeys;

  if (!hidden.size) return;

  const received = Array.isArray(user.receivedGifts)
    ? user.receivedGifts
    : [];

  const inventory = Array.isArray(user.inventory)
    ? user.inventory
    : [];

  const existingCounts = Object.create(null);
  const removeInventoryCounts = Object.create(null);
  const visibleReceived = [];

  for (const gift of received) {
    const itemId = gift && gift.itemId != null
      ? String(gift.itemId)
      : '';

    if (itemId) {
      existingCounts[itemId] =
        (existingCounts[itemId] || 0) + 1;
    }

    const visibilityKey =
      gift && gift.id != null
        ? `gift:${String(gift.id)}`
        : '';

    if (
      visibilityKey
      && hidden.has(visibilityKey)
    ) {
      if (itemId) {
        removeInventoryCounts[itemId] =
          (removeInventoryCounts[itemId] || 0) + 1;
      }

      continue;
    }

    visibleReceived.push(gift);
  }

  copy.receivedGifts = visibleReceived;

  // Reproduce the same inventory reconciliation used by app.html.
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
      const visibilityKey =
        `inv:${itemId}:${index}`;

      if (hidden.has(visibilityKey)) {
        removeInventoryCounts[itemId] =
          (removeInventoryCounts[itemId] || 0) + 1;
      }
    }
  }

  if (
    Object.keys(removeInventoryCounts).length
  ) {
    const remaining = {
      ...removeInventoryCounts,
    };

    copy.inventory = inventory.filter(
      (rawItemId) => {
        const itemId = String(
          rawItemId == null
            ? ''
            : rawItemId
        );

        if (
          itemId
          && (remaining[itemId] || 0) > 0
        ) {
          remaining[itemId] -= 1;
          return false;
        }

        return true;
      },
    );
  }
}


function applyMarketListedGiftHiding(user, copy) {
  if (!user || !copy) return;

  const listings =
    Array.isArray(user.usernameMarketListings)
      ? user.usernameMarketListings
      : [];

  const listedGiftIds = new Set(
    listings
      .filter(
        (listing) =>
          listing
          && listing.type === 'gift'
          && listing.giftId != null
      )
      .map(
        (listing) =>
          String(listing.giftId)
      )
      .filter(Boolean),
  );

  if (!listedGiftIds.size) return;

  const visibleReceived =
    Array.isArray(copy.receivedGifts)
      ? copy.receivedGifts
      : [];

  const removalCounts =
    Object.create(null);

  const nextReceived = [];

  for (const gift of visibleReceived) {
    const id = String(
      gift && gift.id || ''
    );

    if (
      id
      && listedGiftIds.has(id)
    ) {
      const itemId = String(
        gift.itemId || ''
      );

      if (itemId) {
        removalCounts[itemId] =
          (removalCounts[itemId] || 0) + 1;
      }

      continue;
    }

    nextReceived.push(gift);
  }

  copy.receivedGifts =
    nextReceived;

  if (
    !Array.isArray(copy.inventory)
    || !Object.keys(removalCounts).length
  ) {
    return;
  }

  const remaining = {
    ...removalCounts,
  };

  copy.inventory =
    copy.inventory.filter(
      (rawItemId) => {
        const itemId = String(
          rawItemId == null
            ? ''
            : rawItemId
        );

        if (
          itemId
          && (remaining[itemId] || 0) > 0
        ) {
          remaining[itemId] -= 1;
          return false;
        }

        return true;
      },
    );
}


/**
 * Removes every reference to a gift the account no longer holds.
 *
 * A gift can leave an account in many ways (transfer, market sale, casino
 * deposit, admin action, and whatever comes next); instead of each of them
 * remembering every place a gift id is kept, the record is tidied here:
 * profile order, hidden-gift keys, favourite gifts and open market listings.
 * Synthetic inventory-only entries (`inv_gift_…`, `inv:…`) are left alone.
 * Returns true when something was removed.
 */
function pruneGiftRefs(user) {
  if (!user || typeof user !== 'object') return false;
  const ids = new Set((Array.isArray(user.receivedGifts) ? user.receivedGifts : [])
    .map((g) => String(g && g.id != null ? g.id : '')).filter(Boolean));
  const synthetic = (id) => /^(inv_gift_|inv:|inventory:)/.test(id);
  let changed = false;
  const keep = (list, test) => {
    const next = list.filter(test);
    if (next.length !== list.length) changed = true;
    return next;
  };

  if (Array.isArray(user.giftDisplayOrder)) {
    user.giftDisplayOrder = keep(user.giftDisplayOrder, (v) => {
      const id = String(v == null ? '' : v);
      return synthetic(id) || ids.has(id);
    });
  }
  if (Array.isArray(user.hiddenProfileGiftKeys)) {
    user.hiddenProfileGiftKeys = keep(user.hiddenProfileGiftKeys, (v) => {
      const key = String(v == null ? '' : v);
      return !key.startsWith('gift:') || ids.has(key.slice(5));
    });
  }
  if (Array.isArray(user.favoriteGifts)) {
    user.favoriteGifts = keep(user.favoriteGifts, (g) => {
      const id = String(g && typeof g === 'object' ? g.id : g);
      return synthetic(id) || ids.has(id);
    });
  }
  if (Array.isArray(user.usernameMarketListings)) {
    user.usernameMarketListings = keep(user.usernameMarketListings,
      (l) => !(l && l.type === 'gift') || ids.has(String(l.giftId || '')));
  }
  if (changed) db.save();
  return changed;
}

function sanitizeUser(user, viewer = null) {

  if (!user || typeof user !== 'object') return user;
  pruneGiftRefs(user);

  const copy = { ...user };
  delete copy.usernameMarketListings;
  for (const field of SECRET_USER_FIELDS) delete copy[field];

  // Expose the presence of question-based 2FA without leaking the answers.
  if (Array.isArray(user.secQuestions) && user.secQuestions.length > 0) {
    copy.hasSecQuestions = true;
  }

  const viewerLogin = viewer ? normHandle(viewer.login) : null;
  const isOwner = viewerLogin && viewerLogin === normHandle(user.login);
  const isAdmin = Boolean(viewer && viewer.isAdmin);

  // XNIGHT v1.30.9:
  // hidden profile gifts are invisible to every non-owner.
  // This applies even when normal profile gift privacy is otherwise public.
  if (!isOwner) {
    applyHiddenProfileGifts(user, copy);
  }

  if (config.privacy.hideForeignEmails) {
    if (!isOwner && !isAdmin) delete copy.email;
  }

  const privacy = getUserPrivacy(user);
  copy.privacy = privacy;

  if (!isOwner && !isAdmin) {
    const friends = areFriends(user, viewer);

    if (!canSeeOnline(user, viewer)) {
      copy.isOnline = false;
      copy.lastSeen = null;
    }

    if (privacy.whoCanSeeGifts === 'nobody' || (privacy.whoCanSeeGifts === 'friends' && !friends)) {
      copy.receivedGifts = [];
      copy.inventory = [];
    }

    if (privacy.whoCanSeeProfile === 'nobody' || (privacy.whoCanSeeProfile === 'friends' && !friends)) {
      copy.isProfilePrivate = true;
    }
  }

  applyMarketListedGiftHiding(user, copy);
  // Required lazily: premium.js depends on this module.
  require('./premium').applyView(user, copy);

  return copy;
}

/** The caller's own record, keeping the fields they are allowed to see. */
function sanitizeSelf(user) {
  if (!user || typeof user !== 'object') return user;
  pruneGiftRefs(user);

  const copy = { ...user };
  delete copy.usernameMarketListings;
  delete copy.password;
  delete copy.twoFactorCode;
  delete copy.sessionToken;
  delete copy.loginHistory;

  copy.privacy = getUserPrivacy(user);

  if (Array.isArray(user.secQuestions)) {
    copy.hasSecQuestions = user.secQuestions.length > 0;
    copy.secQuestions = user.secQuestions.map((q) => ({ q: q && q.q ? q.q : '' }));
  }
  applyMarketListedGiftHiding(user, copy);
  require('./premium').applyView(user, copy);

  return copy;
}

function isPartyToMessage(message, login) {
  if (!login) return false;
  const sender = normHandle(message.sender);
  const receiver = normHandle(message.receiver || message.recipient);
  return sender === login || receiver === login;
}

/**
 * Builds the `/api/db` payload for a specific viewer.
 *
 * Direct messages are loaded through the dedicated /api/direct_messages endpoint
 * and are intentionally excluded from this bootstrap. This keeps large private
 * attachments out of /api/db and avoids sending the same message history twice.
 */
function buildDbResponse(viewer) {
  const doc = db.get();
  const viewerLogin = viewer ? normHandle(viewer.login) : null;
  const isAdmin = Boolean(viewer && viewer.isAdmin);

  const payload = {
    users: doc.users.map((u) => sanitizeUser(u, viewer)),
    posts: doc.posts,
    comments: doc.comments,
    publics: doc.publics,
    // Notifications and direct messages are account-scoped data. Notifications
    // stay in the bootstrap payload because they are tiny; direct messages use
    // the dedicated /api/direct_messages endpoint so large private attachments
    // never bloat the social bootstrap response.
    notifications: viewerLogin
      ? doc.notifications.filter((n) => normHandle(n.targetUser) === viewerLogin)
      : [],
    shop_items: visibleShopItems(viewer),
  };

  // Replace the viewer's own entry with the richer self view.
  if (viewerLogin) {
    payload.users = payload.users.map(
      (u) => (normHandle(u.login) === viewerLogin ? sanitizeSelf(viewer) : u),
    );
  }

  return payload;
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------
/* XNIGHT v1.30 Multi Usernames */
function userAliasHandles(user) {
  const source = Array.isArray(user && user.aliases) ? user.aliases : [];
  return source.map((item) => normHandle(item)).filter(Boolean);
}

function findUserByLogin(login) {
  const target = normHandle(login);
  if (!target) return null;

  const users = db.get().users;
  const direct = users.find((u) => normHandle(u.login) === target);
  if (direct) return direct;

  return users.find((u) => userAliasHandles(u).includes(target)) || null;
}

/** Also matches aliases and previous handles, so a rename does not orphan a profile URL. */
function findUserByAnyHandle(handle) {
  const target = normHandle(handle);
  if (!target) return null;

  const direct = findUserByLogin(target);
  if (direct) return direct;

  const doc = db.get();
  return doc.users.find((u) => {
    if (String(u.id) === target) return true;
    const prev = Array.isArray(u.previousLogins) ? u.previousLogins : [];
    return prev.some((p) => normHandle(p) === target);
  }) || null;
}

function nftHandleOf(item) {
  if (item && typeof item === 'object') return normHandle(item.name);
  return normHandle(item);
}

/** True when a handle is used by any user, NFT username or channel. */
function isHandleTaken(handle, { ignoreUserLogin = null, ignorePublicId = null } = {}) {
  const target = normHandle(handle);
  if (!target) return false;

  const doc = db.get();
  const ignoreLogin = normHandle(ignoreUserLogin);

    for (const u of doc.users) {
      const login = normHandle(u.login);
      if (login === target && login !== ignoreLogin) return true;

      const aliases = userAliasHandles(u);
      if (login !== ignoreLogin && aliases.includes(target)) return true;

      const nfts = Array.isArray(u.nftUsernames) ? u.nftUsernames : [];
      if (nfts.some((n) => nftHandleOf(n) === target)) return true;
    }

  for (const p of doc.publics) {
    const handleStr = normHandle(p.handle || p.slug);
    if (handleStr === target && String(p.id) !== String(ignorePublicId == null ? '' : ignorePublicId)) {
      return true;
    }
  }

  return false;
}

// ---------------------------------------------------------------------------
// Audit log / reports (persisted in the DB document)
// ---------------------------------------------------------------------------
function addAuditLog(adminLogin, action, target, details = '') {
  const doc = db.get();
  doc.auditLogs.push({
    id: Date.now() + Math.floor(Math.random() * 1000),
    timestamp: new Date().toISOString(),
    admin: normHandle(adminLogin),
    action,
    target,
    details: typeof details === 'string' ? details : JSON.stringify(details),
  });
  if (doc.auditLogs.length > AUDIT_LOG_LIMIT) {
    doc.auditLogs = doc.auditLogs.slice(-AUDIT_LOG_LIMIT);
  }
  db.save();
}

function addReport({ reporter, targetType, targetId, reason }) {
  const doc = db.get();
  const entry = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    timestamp: new Date().toISOString(),
    reporter: normHandle(reporter),
    targetType: targetType || null,
    targetId: targetId == null ? null : targetId,
    reason: String(reason || 'Нарушение правил').trim().slice(0, 500),
    status: 'pending',
  };
  doc.reports.push(entry);
  if (doc.reports.length > REPORTS_LIMIT) {
    doc.reports = doc.reports.slice(-REPORTS_LIMIT);
  }
  db.save();
  return entry;
}

// ---------------------------------------------------------------------------
// Shop
// ---------------------------------------------------------------------------
function sortShopItems(items) {
  items.sort((a, b) => toInt(a.price, 0) - toInt(b.price, 0));
  return items;
}

/** The catalogue as a viewer may see it: hidden entries are for admins only. */
function visibleShopItems(viewer) {
  const items = getShopItems();
  if (viewer && viewer.isAdmin) return items;
  return items.filter((i) => !i.hidden);
}

function getShopItems() {
  const doc = db.get();
  if (!Array.isArray(doc.shop_items) || doc.shop_items.length === 0) {
    doc.shop_items = JSON.parse(JSON.stringify(db.DEFAULT_SHOP_ITEMS));
    db.save();
  }
  return sortShopItems(doc.shop_items);
}

module.exports = {
  recordLogin,
  presenceModeOf,
  canSeeOnline,
  USERNAME_RE,
  PASSWORD_STRONG,
  normHandle,
  normLogin,
  toInt,
  sanitizeUser,
  sanitizeSelf,
  buildDbResponse,
  findUserByLogin,
  findUserByAnyHandle,
  isHandleTaken,
  addAuditLog,
  addReport,
  sortShopItems,
  getShopItems,
  visibleShopItems,
  pruneGiftRefs,
  isPartyToMessage,
  areFriends,
  getUserPrivacy,
};
