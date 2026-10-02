'use strict';

/**
 * Administration.
 *
 * Every route in this module sits behind `requireAdmin`, which reads the
 * identity from the session token. The previous scheme trusted an `adminLogin`
 * string in the request body, so anybody who knew an administrator's handle
 * held full privileges.
 */

const express = require('express');

const db = require('../lib/db');
const helpers = require('../lib/helpers');
const casino = require('../lib/casino');
const sessions = require('../lib/sessions');
const ws = require('../lib/websocket');
const log = require('../lib/log');
const media = require('../lib/media');
const gifts = require('../lib/gifts');
const { requireAdmin } = require('../lib/middleware/auth');
const reloadOnChange = require('../lib/middleware/reloadOnChange');
const { badRequest, notFound } = require('../lib/middleware/errors');

const router = express.Router();

// Applies to every route below.
router.use(requireAdmin);
// Shop catalogue and prices: reload every open page.
router.use(reloadOnChange(['/shop/items/update', '/shop/items/import'], 'shop'));

function cleanGrantBadge(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const title = String(raw.title || '').trim().slice(0, 80);
  if (!title) return null;

  const id = String(raw.id || `cb_${Date.now()}_${Math.floor(Math.random() * 100000)}`)
    .trim()
    .slice(0, 160);

  const desc = String(raw.desc || 'Официальный значок XNight').trim().slice(0, 240);
  const colorRaw = String(raw.color || '#1d9bf0').trim();
  const color = /^#[0-9a-f]{6}$/i.test(colorRaw) ? colorRaw : '#1d9bf0';
  const icon = String(raw.icon || '').trim();

  return media.externalizePublicDeep({
    id,
    icon,
    title,
    desc,
    color,
  });
}

function cleanGrantBadges(raw) {
  const source = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();

  for (const item of source) {
    const badge = cleanGrantBadge(item);
    if (!badge) continue;

    const key = String(badge.id || badge.title).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(badge);

    if (out.length >= 64) break;
  }

  return out;
}

/* XNIGHT v1.30 Multi Usernames */
function cleanGrantAliases(raw, target) {
  const source = Array.isArray(raw) ? raw : [];
  const targetLogin = helpers.normHandle(target.login);
  const out = [];
  const seen = new Set();

  for (const item of source) {
    const name = helpers.normHandle(item);
    if (!name || name === targetLogin || seen.has(name)) continue;

    if (!helpers.USERNAME_RE.test(name)) {
      const err = new Error(`Юзернейм @${name}: 4-8 символов, только латиница, цифры и подчёркивание`);
      err.code = 'username_invalid';
      throw err;
    }

    if (helpers.isHandleTaken(name, { ignoreUserLogin: targetLogin })) {
      const err = new Error(`Юзернейм @${name} уже занят`);
      err.code = 'username_taken';
      throw err;
    }

    seen.add(name);
    out.push(name);
  }

  // No numeric limit here: this route is admin-only.
  return out;
}

function cleanGrantNftUsernames(raw, target, doc) {
  const source = Array.isArray(raw) ? raw : [];
  const targetLogin = helpers.normHandle(target.login);

  // Handles already owned by the target are allowed to remain in its list.
  const currentTargetNames = new Set(
    (Array.isArray(target.nftUsernames) ? target.nftUsernames : [])
      .map((item) => helpers.normHandle(item && typeof item === 'object' ? item.name : item))
      .filter(Boolean),
  );

  const reservedByOthers = new Set();

  for (const user of doc.users) {
    const login = helpers.normHandle(user.login);
    if (login && login !== targetLogin) reservedByOthers.add(login);

    if (login === targetLogin) continue;
    for (const item of Array.isArray(user.nftUsernames) ? user.nftUsernames : []) {
      const name = helpers.normHandle(item && typeof item === 'object' ? item.name : item);
      if (name) reservedByOthers.add(name);
    }
  }

  for (const pub of doc.publics || []) {
    const handle = helpers.normHandle(pub.handle || pub.slug);
    if (handle) reservedByOthers.add(handle);
  }

  const out = [];
  const seen = new Set();

  for (const item of source) {
    const name = helpers.normHandle(item && typeof item === 'object' ? item.name : item);
    if (!name || seen.has(name)) continue;

    if (reservedByOthers.has(name) && !currentTargetNames.has(name)) {
      const err = new Error(`Юзернейм @${name} уже занят`);
      err.code = 'username_taken';
      throw err;
    }

    const price = helpers.toInt(item && typeof item === 'object' ? item.price : 10, 10);
    out.push({ name, price: Math.max(1, Math.min(1000000000, price)) });
    seen.add(name);

    if (out.length >= 128) break;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
function withLastLogin(u, viewer) {
  const last = Array.isArray(u.loginHistory) && u.loginHistory[0] ? u.loginHistory[0] : null;
  return { ...helpers.sanitizeUser(u, viewer), lastLogin: last };
}

// ---------------------------------------------------------------------------
// Support inbox: conversations with @support, answered by site admins
// ---------------------------------------------------------------------------
const support = require('../lib/support');

router.get('/support/threads', (req, res) => {
  res.json({ success: true, threads: support.threads() });
});

router.get('/support/thread', (req, res) => {
  const login = helpers.normHandle(req.query.login);
  const user = helpers.findUserByLogin(login);
  if (!user) return res.status(404).json({ error: 'Пользователь не найден' });
  const messages = support.messagesWith(login);
  // Opening the thread marks the user's messages as read by support.
  let changed = false;
  for (const m of messages) {
    if (helpers.normHandle(m.sender) === login && !m.read) { m.read = true; changed = true; }
  }
  if (changed) {
    db.save();
    ws.deliverMessagesRead(login, support.SUPPORT_LOGIN);
  }
  return res.json({
    success: true,
    user: { login: user.login, name: user.name || user.login, email: user.email || '', id: user.id },
    messages: messages.map((m) => ({
      id: m.id, sender: m.sender, text: m.text || '', image: m.image || null, timestamp: m.timestamp, read: !!m.read,
    })),
  });
});

router.post('/support/reply', (req, res) => {
  const doc = db.get();
  const login = helpers.normHandle(req.body.login);
  const user = helpers.findUserByLogin(login);
  if (!user || support.isSupportLogin(login)) return res.status(404).json({ error: 'Пользователь не найден' });
  const text = String(req.body.text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 4000);
  if (!text) return res.status(400).json({ error: 'Пустой ответ' });
  const message = {
    id: `m_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`,
    sender: support.SUPPORT_LOGIN,
    receiver: login,
    text,
    image: null,
    timestamp: Date.now(),
    createdAt: new Date().toISOString(),
    read: false,
    supportAgent: helpers.normHandle(req.user.login),
  };
  doc.directMessages.push(message);
  db.save();
  ws.deliverDirectMessage(message);
  ws.invalidate('directMessages', { participants: [support.SUPPORT_LOGIN, login], action: 'created' }, {
    logins: [support.SUPPORT_LOGIN, login],
  });
  helpers.addAuditLog(req.user.login, 'support_reply', login, text.slice(0, 80));
  return res.json({ success: true, message: { id: message.id, sender: message.sender, text, timestamp: message.timestamp, read: false } });
});

// Sign-in history and active sessions of one account.
router.get('/user_logins', (req, res) => {
  const target = helpers.findUserByLogin(helpers.normHandle(req.query.login));
  if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
  return res.json({
    success: true,
    login: target.login,
    history: Array.isArray(target.loginHistory) ? target.loginHistory : [],
    sessions: sessions.listForUser(target),
  });
});

router.post('/users', (req, res) => {
  const doc = db.get();
  res.json({ users: doc.users.map((u) => withLastLogin(u, req.user)) });
});

router.get('/users', (req, res) => {
  const doc = db.get();
  res.json({ users: doc.users.map((u) => withLastLogin(u, req.user)) });
});


// ---------------------------------------------------------------------------
// XNIGHT v1.31.5 — Admin NFT Gift Grant
// ---------------------------------------------------------------------------

function isAdminGrantNftItem(item) {
  if (!item) return false;

  return Boolean(
    item.isNft
    || String(item.category || '').toLowerCase()
      === 'nft_gift'
  );
}


function compactAdminGrantItem(item) {
  if (!item) return null;

  return {
    id: String(item.id || ''),
    name: String(item.name || 'NFT Подарок'),
    giftKey: item.giftKey || null,
    modelKey: item.modelKey || null,

    maxSupply:
      helpers.toInt(
        item.maxSupply,
        0,
      ),

    soldCount:
      helpers.toInt(
        item.soldCount,
        0,
      ),

    img: item.img || null,
  };
}


function compactAdminGrantModel(item) {
  return {
    id: String(item.id || ''),
    name: String(item.name || ''),
    tier: item.tier || null,

    rarityPercent:
      item.rarityPercent != null
        ? item.rarityPercent
        : null,

    img: item.img || null,
  };
}


function compactAdminGrantBackdrop(item) {
  return {
    id: String(item.id || ''),
    name: String(item.name || ''),
    tier: item.tier || null,

    rarityPercent:
      item.rarityPercent != null
        ? item.rarityPercent
        : null,

    centerColor:
      item.centerColor || null,

    edgeColor:
      item.edgeColor || null,

    patternColor:
      item.patternColor || null,

    textColor:
      item.textColor || null,
  };
}


function compactAdminGrantPattern(item) {
  return {
    id: String(item.id || ''),
    name: String(item.name || ''),
    tier: item.tier || null,

    rarityPercent:
      item.rarityPercent != null
        ? item.rarityPercent
        : null,

    symbol:
      item.symbol || null,

    symbolUrl:
      item.symbolUrl || null,
  };
}


function findAdminGrantAttribute(
  source,
  key,
) {
  const target =
    String(
      key == null
        ? ''
        : key,
    ).trim();

  if (
    !target
    || !Array.isArray(source)
  ) {
    return null;
  }

  const byId =
    source.find(
      (item) =>
        String(item && item.id || '')
        === target,
    );

  if (byId) return byId;

  const low =
    target.toLowerCase();

  return (
    source.find(
      (item) =>
        String(
          item && item.name || '',
        )
          .trim()
          .toLowerCase()
        === low,
    )
    || null
  );
}


function adminGrantUsedNumbers(
  doc,
  itemId,
) {
  const target =
    String(itemId || '');

  const numbers =
    new Set();

  for (const user of doc.users || []) {
    for (
      const gift
      of Array.isArray(user.receivedGifts)
        ? user.receivedGifts
        : []
    ) {
      if (
        String(gift && gift.itemId || '')
        !== target
      ) {
        continue;
      }

      const number =
        gift
        && gift.upgrade
        && Number(
          gift.upgrade.number
        );

      if (
        Number.isSafeInteger(number)
        && number > 0
      ) {
        numbers.add(number);
      }
    }
  }

  // Gifts held by the casino are out of every profile but still exist, so
  // their numbers are taken as well.
  for (const n of casino.numbersHeld(target)) numbers.add(n);

  return numbers;
}


// ---------------------------------------------------------------------------
// Shop management (xnight admin panel → «Магазин»): visibility, prices, supply.
// ---------------------------------------------------------------------------
function shopError(res, e) {
  return res.status(e && e.status ? e.status : 400).json({ error: (e && e.message) || 'Ошибка', code: 'shop_admin' });
}

router.get('/shop/items', (req, res) => {
  res.json({ success: true, items: casino.shopCatalogue() });
});

router.post('/shop/items/update', (req, res) => {
  try {
    const result = casino.updateShopItems(req.body.ids || req.body.id, req.body.patch || {});
    if (result.changes.length) {
      helpers.addAuditLog(req.user.login, 'shop_items_update', `${result.updated} items`, result.changes.slice(0, 50).join('; '));
    }
    return res.json({ success: true, ...result, items: casino.shopCatalogue() });
  } catch (e) { return shopError(res, e); }
});

router.post('/shop/items/import', async (req, res) => {
  try {
    const result = await casino.importAllGifts(req.body || {});
    helpers.addAuditLog(req.user.login, 'shop_items_import', 'api.changes.tg', `added=${result.added}`);
    return res.json({ success: true, ...result, items: casino.shopCatalogue() });
  } catch (e) { return shopError(res, e); }
});

// Get current NFT catalogue or attributes for one collection.
router.get(
  '/nft_gift_grant/catalog',
  async (req, res) => {
    const doc = db.get();

    const nftItems =
      (doc.shop_items || [])
        .filter(
          isAdminGrantNftItem,
        );

    const items =
      nftItems
        .map(
          compactAdminGrantItem,
        )
        .filter(Boolean);


    const itemId =
      String(
        req.query.itemId || '',
      ).trim();


    if (!itemId) {
      return res.json({
        success: true,
        items,
      });
    }


    const shopItem =
      nftItems.find(
        (item) =>
          String(item.id)
          === itemId,
      );


    if (!shopItem) {
      return notFound(
        res,
        'NFT подарок не найден в магазине',
      );
    }


    let tables;

    try {
      tables =
        await gifts.resolveTables(
          shopItem,
        );
    } catch (error) {
      log.warn(
        `admin nft grant tables failed: ${error.message}`,
      );

      return badRequest(
        res,
        'Не удалось загрузить атрибуты подарка',
      );
    }


    const usedNumbers =
      Array.from(
        adminGrantUsedNumbers(
          doc,
          shopItem.id,
        ),
      )
        .sort(
          (a, b) => a - b,
        );


    return res.json({
      success: true,

      item:
        compactAdminGrantItem(
          shopItem,
        ),

      source:
        tables.source || null,

      models:
        (tables.models || [])
          .map(
            compactAdminGrantModel,
          ),

      backdrops:
        (tables.backdrops || [])
          .map(
            compactAdminGrantBackdrop,
          ),

      patterns:
        (tables.patterns || [])
          .map(
            compactAdminGrantPattern,
          ),

      usedNumbers,

      counter:
        helpers.toInt(
          doc.giftCounters
          && doc.giftCounters[
            shopItem.id
          ],
          0,
        ),
    });
  },
);


// Grant an exact collectible combination.
router.post(
  '/nft_gift_grant',
  async (req, res) => {
    const doc = db.get();

    const targetLogin =
      helpers.normHandle(
        req.body.targetLogin,
      );

    const itemId =
      String(
        req.body.itemId || '',
      ).trim();

    const number =
      helpers.toInt(
        req.body.number,
        0,
      );


    if (!targetLogin) {
      return badRequest(
        res,
        'Укажите пользователя',
      );
    }


    const target =
      helpers.findUserByLogin(
        targetLogin,
      );


    if (!target) {
      return notFound(
        res,
        'Пользователь не найден',
      );
    }


    const shopItem =
      (doc.shop_items || [])
        .find(
          (item) =>
            String(item.id)
            === itemId,
        );


    if (
      !shopItem
      || !isAdminGrantNftItem(
        shopItem,
      )
    ) {
      return badRequest(
        res,
        'Выберите NFT подарок из магазина',
      );
    }


    const maxSupply =
      helpers.toInt(
        shopItem.maxSupply,
        0,
      );

    const soldCount =
      helpers.toInt(
        shopItem.soldCount,
        0,
      );


    // Admins may issue any number, sold out or not, inside the edition or
    // beyond it. Only an existing number cannot be issued twice.


    if (
      !Number.isSafeInteger(number)
      || number < 1
    ) {
      return badRequest(
        res,
        'Номер должен быть целым числом больше 0',
      );
    }




    const usedNumbers =
      adminGrantUsedNumbers(
        doc,
        shopItem.id,
      );


    if (
      usedNumbers.has(number)
    ) {
      return badRequest(
        res,
        `NFT #${number} уже существует в этой коллекции`,
      );
    }


    let tables;

    try {
      tables =
        await gifts.resolveTables(
          shopItem,
        );
    } catch (error) {
      log.warn(
        `admin nft grant tables failed: ${error.message}`,
      );

      return badRequest(
        res,
        'Не удалось загрузить атрибуты подарка',
      );
    }


    const model =
      findAdminGrantAttribute(
        tables.models,
        req.body.modelId,
      );

    const backdrop =
      findAdminGrantAttribute(
        tables.backdrops,
        req.body.backdropId,
      );

    const pattern =
      findAdminGrantAttribute(
        tables.patterns,
        req.body.patternId,
      );


    if (!model) {
      return badRequest(
        res,
        'Выбранная модель не существует у этого подарка',
      );
    }


    if (!backdrop) {
      return badRequest(
        res,
        'Выбранный цвет / фон не существует у этого подарка',
      );
    }


    if (!pattern) {
      return badRequest(
        res,
        'Выбранный узор не существует у этого подарка',
      );
    }


    const now =
      new Date()
        .toISOString();

    const giftId =
      `gift_admin_${Date.now()}_`
      + Math.random()
        .toString(36)
        .slice(2, 9);

    const giftName =
      String(
        shopItem.name
        || 'NFT Подарок',
      );


    const upgrade = {
      isUnique: true,

      number,

      slug:
        gifts.buildSlug(
          giftName,
          number,
        ),

      title:
        `${giftName} #${number}`,

      attributeSource:
        tables.source || null,

      model: {
        name: model.name,
        id: model.id,
        tier: model.tier,

        rarityPercent:
          model.rarityPercent,

        hue:
          model.hue,
      },

      backdrop: {
        name: backdrop.name,
        id: backdrop.id,
        tier: backdrop.tier,

        rarityPercent:
          backdrop.rarityPercent,

        centerColor:
          backdrop.centerColor,

        edgeColor:
          backdrop.edgeColor,

        patternColor:
          backdrop.patternColor,

        textColor:
          backdrop.textColor,
      },

      pattern: {
        name: pattern.name,
        id: pattern.id,
        tier: pattern.tier,

        rarityPercent:
          pattern.rarityPercent,

        symbol:
          pattern.symbol || null,

        symbolUrl:
          pattern.symbolUrl || null,
      },

      img:
        model.img
        || shopItem.img
        || null,

      tgs:
        model.tgs
        || shopItem.tgs
        || null,

      jsonUrl:
        model.jsonUrl
        || shopItem.jsonUrl
        || null,

      upgradedAt:
        now,

      upgradedBy:
        helpers.normHandle(
          req.user.login,
        ),

      adminGranted: true,
    };


    const gift = {
      id: giftId,
      itemId: shopItem.id,

      senderLogin:
        req.user.login,

      senderName:
        req.user.name
        || req.user.login,

      senderAvatar:
        req.user.avatarImg
        || '',

      comment: '',
      img:
        shopItem.img
        || null,

      tgs:
        shopItem.tgs
        || null,

      jsonUrl:
        shopItem.jsonUrl
        || null,

      name:
        giftName,

      price:
        helpers.toInt(
          shopItem.price,
          0,
        ),

      createdAt:
        now,

      timestamp:
        Date.now(),

      upgrade,

      isUnique: true,

      adminGranted: true,

      adminGrantedBy:
        helpers.normHandle(
          req.user.login,
        ),

      adminGrantedAt:
        now,
    };


    if (
      !Array.isArray(
        target.inventory,
      )
    ) {
      target.inventory = [];
    }

    if (
      !Array.isArray(
        target.receivedGifts,
      )
    ) {
      target.receivedGifts = [];
    }


    target.inventory.push(
      shopItem.id,
    );

    target.receivedGifts.push(
      gift,
    );


    // A number inside the edition takes one copy out of it; a number beyond
    // the edition is extra and leaves the supply as it is.
    const withinEdition = maxSupply === 0 || number <= maxSupply;
    if (withinEdition) {
      shopItem.soldCount =
        soldCount + 1;
    }


    if (
      !doc.giftCounters
      || typeof doc.giftCounters
        !== 'object'
    ) {
      doc.giftCounters = {};
    }


    const oldCounter =
      helpers.toInt(
        doc.giftCounters[
          shopItem.id
        ],
        0,
      );


    /*
     * The sequential counter is not moved: regular upgrades keep their order
     * and simply skip this number when they reach it (gifts.nextCollectibleNumber
     * never hands out a number that already exists).
     */
    void oldCounter;


    db.save();


    helpers.addAuditLog(
      req.user.login,
      'admin_grant_nft_gift',
      target.login,

      `${shopItem.name} #${number}; `
      + `model=${model.name}; `
      + `backdrop=${backdrop.name}; `
      + `pattern=${pattern.name}`,
    );


    ws.invalidate(
      'users',
      {
        login:
          helpers.normHandle(
            target.login,
          ),

        action:
          'admin_nft_gift_grant',
      },
    );


    ws.invalidate(
      'shop',
      {
        itemId:
          shopItem.id,

        action:
          'admin_nft_gift_grant',
      },
    );


    return res.json({
      success: true,

      gift: {
        id:
          gift.id,

        itemId:
          gift.itemId,

        title:
          upgrade.title,

        number:
          upgrade.number,

        model:
          upgrade.model,

        backdrop:
          upgrade.backdrop,

        pattern:
          upgrade.pattern,

        img:
          upgrade.img,
      },

      target: {
        login:
          target.login,

        name:
          target.name
          || target.login,
      },

      item: {
        id:
          shopItem.id,

        name:
          shopItem.name,

        maxSupply,

        soldCount:
          shopItem.soldCount,
      },
    });
  },
);


router.post('/user_action', (req, res) => {
  const doc = db.get();
  const action = String(req.body.action || '');
  const targetLogin = helpers.normHandle(req.body.targetLogin);
  const me = helpers.normHandle(req.user.login);

  if (!targetLogin) return badRequest(res, 'Укажите пользователя');

  const target = helpers.findUserByLogin(targetLogin);
  if (!target) return notFound(res, 'Целевой пользователь не найден');

  /*
   * XNIGHT v1.31.8 — protected root administrator.
   *
   * Protection is based on the canonical login returned
   * by the server. Calling the same account through an alias
   * therefore does not bypass the protection.
   */
  const canonicalProtectedLogin =
    helpers.normHandle(
      target && target.login
    );

  if (
    canonicalProtectedLogin === 'xnight'
    && [
      'toggle_admin',
      'toggle_ban',
      'delete_user',
    ].includes(action)
  ) {
    return badRequest(
      res,
      '@xnight — защищённый главный администратор. '
      + 'Нельзя снять права, забанить или удалить аккаунт.'
    );
  }

  // Guard rails: an admin cannot lock themselves out or delete their account.
  if (targetLogin === me && ['toggle_ban', 'toggle_admin', 'delete_user'].includes(action)) {
    return badRequest(res, 'Нельзя применить это действие к своему аккаунту');
  }

  switch (action) {
    case 'toggle_ban': {
      target.isBanned = !target.isBanned;
      if (target.isBanned) sessions.revokeAllForUser(target);
      helpers.addAuditLog(me, 'toggle_ban', targetLogin, `banned=${target.isBanned}`);
      break;
    }
    case 'toggle_admin': {
      const canonicalTargetLogin =
        helpers.normHandle(
          target && target.login
        );

      /*
       * XNIGHT v1.31.7
       * @xnight is the protected root administrator.
       *
       * Check the canonical account resolved by the server,
       * not merely targetLogin from the request. This also
       * prevents removing admin rights by addressing the same
       * account through one of its aliases.
       *
       * We block only REMOVAL. If the flag were ever false,
       * granting admin again remains possible.
       */
      if (
        canonicalTargetLogin === 'xnight'
        && target.isAdmin
      ) {
        return badRequest(
          res,
          '@xnight — защищённый главный администратор'
        );
      }

      target.isAdmin = !target.isAdmin;

      // A privilege change must not be carried by tokens minted before it:
      // dropping admin has to take effect on the sessions that already hold it.
      sessions.revokeAllForUser(target);

      helpers.addAuditLog(
        me,
        'toggle_admin',
        canonicalTargetLogin || targetLogin,
        `admin=${target.isAdmin}`
      );

      break;
    }
    case 'add_points': {
      const delta = helpers.toInt(req.body.points, 0);
      target.points = Math.max(0, helpers.toInt(target.points, 0) + delta);
      helpers.addAuditLog(me, 'add_points', targetLogin, `delta=${delta} total=${target.points}`);
      break;
    }
    case 'set_aliases': {
      let aliases;
      try {
        aliases = cleanGrantAliases(req.body.aliases, target);
      } catch (err) {
        return badRequest(res, err && err.message ? err.message : 'Некорректный юзернейм');
      }
      target.aliases = aliases;
      helpers.addAuditLog(me, 'set_aliases', targetLogin, `aliases=${aliases.length}`);
      break;
    }
    case 'set_profile_grants': {
      let nftUsernames;
      try {
        nftUsernames = cleanGrantNftUsernames(req.body.nftUsernames, target, doc);
      } catch (err) {
        return badRequest(res, err && err.message ? err.message : 'Некорректный NFT-юзернейм');
      }

      target.isVerified = Boolean(req.body.isVerified);
      target.isRedVerified = Boolean(req.body.isRedVerified);
      target.hasAdminBadge = Boolean(req.body.hasAdminBadge);
      target.nftUsernames = nftUsernames;
      target.customBadges = cleanGrantBadges(req.body.customBadges);

      helpers.addAuditLog(
        me,
        'set_profile_grants',
        targetLogin,
        `verified=${target.isVerified} red=${target.isRedVerified} `
          + `adminBadge=${target.hasAdminBadge} nftUsernames=${target.nftUsernames.length} `
          + `customBadges=${target.customBadges.length}`,
      );
      break;
    }
    case 'assign_custom_badge': {
      const badge = cleanGrantBadge(req.body.badge);
      if (!badge) return badRequest(res, 'Некорректный значок');

      if (!Array.isArray(target.customBadges)) target.customBadges = [];
      const exists = target.customBadges.some((item) => {
        const sameId = badge.id && item && String(item.id || '') === String(badge.id);
        const sameTitle = item && String(item.title || '').toLowerCase() === String(badge.title || '').toLowerCase();
        return sameId || sameTitle;
      });

      if (!exists) target.customBadges.push(badge);
      helpers.addAuditLog(me, 'assign_custom_badge', targetLogin, badge.title);
      break;
    }
    case 'remove_custom_badge': {
      const key = String(req.body.badgeKey || '').trim();
      if (!key) return badRequest(res, 'Укажите значок');

      if (!Array.isArray(target.customBadges)) target.customBadges = [];
      target.customBadges = target.customBadges.filter((item) => (
        String(item && item.id || '') !== key
        && String(item && item.title || '') !== key
      ));

      helpers.addAuditLog(me, 'remove_custom_badge', targetLogin, key);
      break;
    }
    case 'delete_user': {
      // Before the record goes, so the sessions are matched by id. Afterwards
      // only the handle would be left to match on — and handles are reusable,
      // which is how a deleted account's tokens once transferred to its
      // namesake.
      sessions.revokeAllForUser(target);
      doc.users = doc.users.filter((u) => helpers.normHandle(u.login) !== targetLogin);
      helpers.addAuditLog(me, 'delete_user', targetLogin);
      break;
    }
    default:
      return badRequest(res, `Неизвестное действие: ${action}`);
  }

  db.save();
  if (action === 'delete_user') {
    ws.invalidate('users', { deletedLogin: targetLogin, action: 'deleted' });
  } else {
    ws.invalidate('users', { login: targetLogin, action: `admin_${action}` });
  }
  return res.json({
    success: true,
    users: doc.users.map((u) => helpers.sanitizeUser(u, req.user)),
  });
});

router.post('/user_control', (req, res) => {
  const doc = db.get();
  const action = String(req.body.action || '');
  const targetLogin = helpers.normHandle(req.body.targetLogin);
  const me = helpers.normHandle(req.user.login);

  if (!targetLogin) return badRequest(res, 'Укажите пользователя');

  const target = helpers.findUserByLogin(targetLogin);
  if (!target) return notFound(res, 'Пользователь не найден');

  switch (action) {
    case 'shadowban': {
      target.isShadowbanned = !target.isShadowbanned;
      helpers.addAuditLog(me, 'toggle_shadowban', targetLogin, `status=${target.isShadowbanned}`);
      break;
    }
    case 'reset_profile': {
      target.name = target.login;
      target.bio = 'Профиль сброшен модератором.';
      target.avatarImg = null;
      target.bannerImg = null;
      helpers.addAuditLog(me, 'reset_profile', targetLogin, 'cleared bio, avatar, banner, name');
      break;
    }
    case 'reset_2fa': {
      target.twoFactorEnabled = false;
      target.twoFactorCode = null;
      target.secQuestions = [];
      // 2FA is a credential; resetting it must not leave sessions that were
      // established under the old factor.
      sessions.revokeAllForUser(target);
      helpers.addAuditLog(me, 'reset_2fa', targetLogin, '2FA reset');
      break;
    }
    case 'revoke_sessions': {
      const removed = sessions.revokeAllForUser(target);
      helpers.addAuditLog(me, 'revoke_sessions', targetLogin, `revoked=${removed}`);
      break;
    }
    case 'toggle_verify': {
      target.isVerified = !target.isVerified;
      helpers.addAuditLog(me, 'toggle_verify', targetLogin, `verified=${target.isVerified}`);
      break;
    }
    case 'toggle_red_verify': {
      target.isRedVerified = !target.isRedVerified;
      helpers.addAuditLog(me, 'toggle_red_verify', targetLogin, `red=${target.isRedVerified}`);
      break;
    }
    case 'remove_follower': {
      const follower = helpers.normHandle(req.body.followerLogin);
      if (Array.isArray(target.followers)) {
        target.followers = target.followers.filter((f) => helpers.normHandle(f) !== follower);
      }
      const other = helpers.findUserByLogin(follower);
      if (other && Array.isArray(other.following)) {
        other.following = other.following.filter((f) => helpers.normHandle(f) !== targetLogin);
      }
      helpers.addAuditLog(me, 'remove_follower', targetLogin, `removed ${follower}`);
      break;
    }
    default:
      return badRequest(res, `Неизвестное действие: ${action}`);
  }

  db.save();
  ws.invalidate('users', { login: targetLogin, action: `admin_${action}` });
  return res.json({
    success: true,
    users: doc.users.map((u) => helpers.sanitizeUser(u, req.user)),
  });
});

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------
router.post('/delete_post', (req, res) => {
  const doc = db.get();
  const postId = String(req.body.postId || '');
  const before = doc.posts.length;

  doc.posts = doc.posts.filter((p) => String(p.id) !== postId);
  if (doc.posts.length === before) return notFound(res, 'Пост не найден');

  db.save();
  helpers.addAuditLog(req.user.login, 'delete_post', postId);
  ws.invalidate('posts', { postId, action: 'deleted' });
  return res.json({ success: true });
});

router.post('/toggle_public_featured', (req, res) => {
  const doc = db.get();
  const id = String(req.body.publicId || '');
  const pub = doc.publics.find((p) => String(p.id) === id);
  if (!pub) return notFound(res, 'Паблик не найден');

  pub.isFeatured = Boolean(req.body.isFeatured);
  db.save();
  helpers.addAuditLog(req.user.login, 'toggle_public_featured', id, `featured=${pub.isFeatured}`);
  ws.invalidate('publics', { publicId: id, action: 'featured_changed' });

  return res.json({ success: true, public: pub });
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
router.post('/reports', (req, res) => {
  res.json({ reports: db.get().reports });
});

router.get('/reports', (req, res) => {
  res.json({ reports: db.get().reports });
});

router.post('/report_action', (req, res) => {
  const doc = db.get();
  const reportId = req.body.reportId;
  const action = String(req.body.action || '');

  const report = doc.reports.find((r) => String(r.id) === String(reportId));
  if (!report) return notFound(res, 'Жалоба не найдена');

  report.status = 'resolved';
  report.actionTaken = action;
  report.resolvedBy = helpers.normHandle(req.user.login);
  report.resolvedAt = new Date().toISOString();

  helpers.addAuditLog(
    req.user.login,
    `report_action:${action}`,
    `${report.targetType}:${report.targetId}`,
    report.reason,
  );

  if (action === 'delete_content' && report.targetType === 'post') {
    doc.posts = doc.posts.filter((p) => String(p.id) !== String(report.targetId));
  }

  db.save();
  if (action === 'delete_content' && report.targetType === 'post') {
    ws.invalidate('posts', { postId: String(report.targetId), action: 'deleted' });
  }
  return res.json({ success: true, reports: doc.reports });
});

// ---------------------------------------------------------------------------
// Feed configuration
// ---------------------------------------------------------------------------
router.post('/feed_config', (req, res) => {
  const doc = db.get();

  if (req.body.newConfig && typeof req.body.newConfig === 'object') {
    const allowed = Object.keys(db.defaultFeedConfig());
    for (const [key, value] of Object.entries(req.body.newConfig)) {
      if (allowed.includes(key) && Number.isFinite(Number(value))) {
        doc.feedConfig[key] = Number(value);
      }
    }
    db.save();
    helpers.addAuditLog(req.user.login, 'update_feed_config', 'system', doc.feedConfig);
  }

  return res.json({ feedConfig: doc.feedConfig });
});

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------
router.post('/audit_log', (req, res) => {
  res.json({ auditLogs: db.get().auditLogs.slice(-100) });
});

router.get('/audit_log', (req, res) => {
  res.json({ auditLogs: db.get().auditLogs.slice(-100) });
});

function wsStats(req, res) {
  res.json({ ...ws.stats(), status: 'operational' });
}

// The front-end calls this with GET; POST is kept for compatibility.
router.get('/ws_stats', wsStats);
router.post('/ws_stats', wsStats);

router.get('/stats', (req, res) => {
  res.json({
    db: db.getStats(),
    ws: ws.stats(),
    uptimeSeconds: Math.round(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    node: process.version,
  });
});

/** Forces a synchronous flush — useful before a deploy. */
router.post('/flush', (req, res) => {
  const ok = db.flush();
  log.info(`admin: manual flush by ${helpers.normHandle(req.user.login)} -> ${ok}`);
  res.json({ success: ok });
});

module.exports = router;
