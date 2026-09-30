'use strict';

/**
 * Shop: catalogue, purchases and gift management.
 *
 * Prices, balances and supply counters are all evaluated server-side; the
 * client only names the item it wants.
 */

const express = require('express');

const db = require('../lib/db');
const helpers = require('../lib/helpers');
const gifts = require('../lib/gifts');
const ws = require('../lib/websocket');
const media = require('../lib/media');
const log = require('../lib/log');
const { requireAuth, requireAdmin } = require('../lib/middleware/auth');
const reloadOnChange = require('../lib/middleware/reloadOnChange');
const rateLimit = require('../lib/middleware/rateLimit');
const { badRequest, notFound } = require('../lib/middleware/errors');

const router = express.Router();
router.use(reloadOnChange(['/admin/add_gift', '/admin/add_nft_gift', '/admin/delete_gift'], 'shop'));

function isGiftListedOnMarket(user, giftId) {
  const target = String(
    giftId == null ? '' : giftId
  ).trim();

  if (!target) return false;

  const listings =
    Array.isArray(user && user.usernameMarketListings)
      ? user.usernameMarketListings
      : [];

  return listings.some(
    (listing) =>
      listing
      && listing.type === 'gift'
      && String(listing.giftId || '') === target,
  );
}


// Cosmetic upgrades with a fixed price and the profile field they set.
const COSMETICS = {
  vip_badge: { price: 200, field: 'badge', value: '⭐ VIP' },
  gold_border: { price: 350, field: 'avatarFrame', value: 'gold-frame' },
  neon_banner: {
    price: 500,
    field: 'bannerStyle',
    value: 'linear-gradient(135deg, #f59e0b, #ec4899, #8b5cf6)',
  },
  pro_title: { price: 300, field: 'titleText', value: 'PRO' },
  legend_title: { price: 800, field: 'titleText', value: 'Легенда' },
};

function catalogue(req, res) {
  res.json({ items: helpers.visibleShopItems(req.user) });
}

router.get('/shop/items', catalogue);
router.post('/shop/items', catalogue);

// ---------------------------------------------------------------------------
// Purchase
// ---------------------------------------------------------------------------
router.post('/shop/buy', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const buyer = req.user;
  const itemId = String(req.body.itemId || '');
  const comment = String(req.body.comment || '').trim().slice(0, 500);

  if (!itemId) return badRequest(res, 'Укажите товар');

  const requested = req.body.recipientLogin || req.body.targetLogin;
  const recipientHandle = helpers.normHandle(requested || buyer.login);
  const recipient = helpers.findUserByLogin(recipientHandle);
  // A typo in the recipient's handle must not turn into a purchase for yourself.
  if (!recipient) return notFound(res, 'Получатель не найден');

  if (helpers.normHandle(recipient.login) !== helpers.normHandle(buyer.login) && !buyer.isAdmin) {
    const privacy = helpers.getUserPrivacy(recipient);
    if (privacy.whoCanSendGifts === 'nobody') {
      return badRequest(res, 'Пользователь ограничил получение подарков');
    }
    if (privacy.whoCanSendGifts === 'friends' && !helpers.areFriends(buyer, recipient)) {
      return badRequest(res, 'Отправка подарков этому пользователю разрешена только друзьям');
    }
  }

  const cosmetic = COSMETICS[itemId];
  const shopItem = doc.shop_items.find((i) => i.id === itemId);

  if (!cosmetic && !shopItem) return badRequest(res, 'Товар не существует');
  if (shopItem && shopItem.hidden && !buyer.isAdmin) return badRequest(res, 'Этот подарок сейчас недоступен');

  const price = cosmetic ? cosmetic.price : helpers.toInt(shopItem.price, 15);
  const balance = helpers.toInt(buyer.points, 0);

  if (balance < price) {
    return badRequest(
      res,
      `Недостаточно nights. Требуется: ${price}, ваш баланс: ${balance}`,
    );
  }

  // Limited editions: check supply before taking payment.
  if (shopItem) {
    const maxSupply = helpers.toInt(shopItem.maxSupply, 0);
    const sold = helpers.toInt(shopItem.soldCount, 0);
    if (maxSupply > 0 && sold >= maxSupply) {
      return badRequest(res, 'Данный NFT подарок распродан! Все экземпляры тиража раскуплены.');
    }
  }

  buyer.points = balance - price;

  if (!Array.isArray(recipient.inventory)) recipient.inventory = [];

  if (cosmetic) {
    if (!recipient.inventory.includes(itemId)) recipient.inventory.push(itemId);
    recipient[cosmetic.field] = cosmetic.value;
  } else {
    recipient.inventory.push(itemId);

    if (!Array.isArray(recipient.receivedGifts)) recipient.receivedGifts = [];
    const gift = {
      id: `gift_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      itemId,
      senderLogin: buyer.login,
      senderName: buyer.name || buyer.login,
      senderAvatar: buyer.avatarImg || '',
      comment,
      // Cached so a gift record survives the catalogue entry being deleted.
      img: shopItem.img || null,
      tgs: shopItem.tgs || null,
      jsonUrl: shopItem.jsonUrl || null,
      name: shopItem.name || 'Подарок',
      price,
      createdAt: new Date().toISOString(),
      timestamp: Date.now(),
    };
    recipient.receivedGifts.push(gift);

    if (!Array.isArray(buyer.sentGifts)) buyer.sentGifts = [];
    buyer.sentGifts.push({ ...gift, recipient: recipient.login });

    shopItem.soldCount = helpers.toInt(shopItem.soldCount, 0) + 1;

    // A service message in the recipient's Saved Messages, as Telegram does.
    doc.directMessages.push({
      id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sender: helpers.normHandle(buyer.login),
      receiver: helpers.normHandle(recipient.login),
      system: true,
      kind: 'gift_received',
      gift: {
        giftId: gift.id,
        itemId,
        name: gift.name,
        price,
        img: gift.img,
        tgs: gift.tgs,
        jsonUrl: gift.jsonUrl,
        comment,
        senderLogin: buyer.login,
        senderName: gift.senderName,
      },
      createdAt: gift.createdAt,
      read: false,
    });
  }

  db.save();
  ws.invalidate('users', {
    logins: [helpers.normHandle(buyer.login), helpers.normHandle(recipient.login)],
    action: 'gift_purchase',
  });
  if (shopItem) ws.invalidate('shop', { itemId, action: 'sold_count_changed' });

  // Non-cosmetic gifts also create a service message. Deliver it to both ends
  // (including self-gifts) and advance the DM revision so reconnect recovery is
  // correct even when the WebSocket was briefly unavailable.
  const recipientHandleNorm = helpers.normHandle(recipient.login);
  const buyerHandleNorm = helpers.normHandle(buyer.login);
  if (!cosmetic) {
    const notice = doc.directMessages[doc.directMessages.length - 1];
    if (notice && notice.system && notice.kind === 'gift_received') {
      ws.invalidate('directMessages', {
        participants: [buyerHandleNorm, recipientHandleNorm],
        action: 'gift_received',
      }, { logins: [buyerHandleNorm, recipientHandleNorm] });
      ws.deliverDirectMessage(notice);
    }
  }

  // Notify the other account about an incoming gift. The sender already has the
  // authoritative POST response and receives the user invalidation above.
  if (recipientHandleNorm !== buyerHandleNorm) {
    ws.sendToLogins([recipientHandleNorm], {
      type: 'gift_received',
      from: buyer.login,
      itemId,
      comment,
    });
  }

  log.info(`shop: ${helpers.normHandle(buyer.login)} bought ${itemId} for ${price} `
    + `-> ${recipientHandleNorm}`);

  return res.json({
    success: true,
    user: helpers.sanitizeSelf(buyer),
    items: helpers.visibleShopItems(buyer),
  });
});

// ---------------------------------------------------------------------------
// Catalogue management (admin only)
// ---------------------------------------------------------------------------
router.post('/admin/add_gift', requireAdmin, (req, res) => {
  const doc = db.get();
  const url = String(media.externalizeDataUri(req.body.url || '') || '').trim();
  const name = String(req.body.name || '').trim();
  const price = helpers.toInt(req.body.price, 15);
  const upgradePrice = helpers.toInt(req.body.upgradePrice, 250);
  const upgradable = req.body.upgradable !== false;

  if (!url) return badRequest(res, 'Укажите ссылку на подарок или изображение!');

  const match = url.match(/(\d{4,25})/);
  let item;

  if (match) {
    const num = match[1];
    item = {
      id: `original_gift_${num}`,
      name: name || `Коллекционный подарок`,
      category: 'gift',
      price,
      upgradePrice,
      upgradable,
      desc: 'Эксклюзивный коллекционный подарок Telegram Originals',
      img: url.includes('cdn.changes.tg')
        ? `https://cdn.changes.tg/gifts/originals/${num}/Original.png`
        : url,
      tgs: `https://cdn.changes.tg/gifts/originals/${num}/Original.tgs`,
      jsonUrl: `https://cdn.changes.tg/gifts/originals/${num}/Original.json`,
    };
  } else {
    const num = String(Date.now());
    item = {
      id: `custom_gift_${num}`,
      name: name || `Подарок #${num.slice(-4)}`,
      category: 'gift',
      price,
      upgradePrice,
      upgradable,
      desc: 'Эксклюзивный коллекционный подарок Telegram Originals',
      img: url,
      tgs: '',
      jsonUrl: '',
    };
  }

  doc.shop_items = doc.shop_items.filter((i) => i.id !== item.id);
  doc.shop_items.push(item);
  helpers.sortShopItems(doc.shop_items);
  db.save();

  helpers.addAuditLog(req.user.login, 'shop_add_gift', item.id, `price=${price}`);
  ws.invalidate('shop', { itemId: item.id, action: 'created' });

  return res.json({ success: true, items: doc.shop_items, added: item });
});

router.post('/admin/add_nft_gift', requireAdmin, (req, res) => {
  const doc = db.get();
  const giftKey = String(req.body.giftKey || '').trim();
  const modelKey = String(req.body.modelKey || '').trim();
  const name = String(req.body.name || '').trim();
  const price = helpers.toInt(req.body.price, 50);
  const upgradePrice = helpers.toInt(req.body.upgradePrice, 250);
  const maxSupply = helpers.toInt(req.body.maxSupply, 100);
  const upgradable = req.body.upgradable !== false;

  if (!giftKey) return badRequest(res, 'Укажите название или ID NFT подарка!');

  const item = {
    id: `nft_gift_${Date.now()}`,
    name: name || `NFT ${giftKey} #${modelKey}`,
    category: 'nft_gift',
    isNft: true,
    giftKey,
    modelKey,
    price,
    upgradePrice,
    maxSupply,
    soldCount: 0,
    upgradable,
    desc: `Лимитированный NFT подарок (Тираж: ${maxSupply > 0 ? maxSupply : 'Безлимитный'})`,
    img: media.externalizeDataUri(req.body.img) || `https://api.changes.tg/model/${giftKey}/${modelKey}.png?size=256`,
    tgs: req.body.tgs || `https://api.changes.tg/model/${giftKey}/${modelKey}.tgs`,
    jsonUrl: req.body.jsonUrl || `https://api.changes.tg/model/${giftKey}/${modelKey}.json`,
  };

  doc.shop_items.push(item);
  helpers.sortShopItems(doc.shop_items);
  db.save();

  helpers.addAuditLog(req.user.login, 'shop_add_nft', item.id, `price=${price} supply=${maxSupply}`);
  ws.invalidate('shop', { itemId: item.id, action: 'created' });

  return res.json({ success: true, items: doc.shop_items, added: item });
});

router.post('/admin/delete_gift', requireAdmin, (req, res) => {
  const doc = db.get();
  const id = String(req.body.id || '');
  const before = doc.shop_items.length;

  doc.shop_items = doc.shop_items.filter((i) => i.id !== id);
  if (doc.shop_items.length === before) return notFound(res, 'Товар не найден');

  helpers.sortShopItems(doc.shop_items);
  db.save();
  helpers.addAuditLog(req.user.login, 'shop_delete_gift', id);
  ws.invalidate('shop', { itemId: id, action: 'deleted' });

  return res.json({ success: true, items: doc.shop_items });
});

// ---------------------------------------------------------------------------
// Gift upgrades (collectibles)
// ---------------------------------------------------------------------------

/**
 * Attribute tables and a sample reel for the spin animation.
 *
 * The tables are per-gift, so the caller passes the gift it intends to upgrade;
 * without one, the built-in tables are returned.
 */
async function upgradePreviewHandler(req, res) {
  const doc = db.get();
  const giftId = String((req.body && req.body.giftId) || req.query.giftId || '');

  let shopItem = null;
  let giftRec = null;
  if (giftId) {
    giftRec = gifts.findOwnedGift(req.user, giftId);
    if (giftRec) {
      shopItem = doc.shop_items.find((i) => i.id === giftRec.itemId)
        // The catalogue entry may be gone; the record caches what is needed.
        || { id: giftRec.itemId, name: giftRec.name, img: giftRec.img };
    }
  }

  if (giftRec) {
    const isUpgradable = await gifts.isGiftUpgradable(shopItem, giftRec);
    if (!isUpgradable) {
      return badRequest(res, 'Этот подарок не поддерживает улучшение');
    }
  }

  const preview = await gifts.upgradePreview(shopItem);
  if (shopItem) {
    preview.price = gifts.getUpgradePrice(shopItem);
  }
  return res.json({ success: true, ...preview });
}

router.get('/gifts/upgrade_preview', requireAuth, upgradePreviewHandler);
router.post('/gifts/upgrade_preview', requireAuth, upgradePreviewHandler);

/**
 * Turns an owned gift into a unique collectible.
 *
 * The roll happens server-side and is returned in full, so the client can spin
 * its reel and land on the attribute that was actually drawn.
 */
router.post('/gifts/upgrade', requireAuth, rateLimit.write(), async (req, res) => {
  const doc = db.get();
  const user = req.user;
  const giftId = String(req.body.giftId || '');

  if (!giftId) return badRequest(res, 'Укажите подарок');

  const giftRec = gifts.findOwnedGift(user, giftId);
  if (!giftRec) return notFound(res, 'Подарок не найден в вашем профиле');

  if (isGiftListedOnMarket(user, giftRec.id)) {
    return badRequest(res, 'Сначала снимите NFT подарок с маркета');
  }

  const shopItem = doc.shop_items.find((i) => i.id === giftRec.itemId) || null;

  const isUpgradable = await gifts.isGiftUpgradable(shopItem, giftRec);
  if (!isUpgradable) {
    return badRequest(res, 'Этот подарок не поддерживает улучшение');
  }

  const price = gifts.getUpgradePrice(shopItem);
  const balance = helpers.toInt(user.points, 0);
  if (balance < price) {
    return badRequest(
      res,
      `Недостаточно nights. Требуется: ${price}, ваш баланс: ${balance}`,
    );
  }

  // The roll may fetch attribute tables, so it happens before any mutation —
  // a failed lookup must not leave the user charged for nothing.
  const upgrade = await gifts.upgradeGift(user, giftRec, shopItem);
  user.points = balance - price;

  // Update existing service message in Saved Messages in-place so the old
  // un-upgraded card transforms into the upgraded collectible card.
  let notice = doc.directMessages.find(
    (m) => m.system && m.gift && String(m.gift.giftId) === String(giftRec.id),
  );

  const giftPayload = {
    giftId: giftRec.id,
    itemId: giftRec.itemId,
    title: upgrade.title,
    slug: upgrade.slug,
    number: upgrade.number,
    img: upgrade.img,
    tgs: upgrade.tgs,
    jsonUrl: upgrade.jsonUrl,
    model: upgrade.model,
    backdrop: upgrade.backdrop,
    pattern: upgrade.pattern,
    comment: giftRec.comment || '',
    senderLogin: giftRec.senderLogin || user.login,
    senderName: giftRec.senderName || user.name || user.login,
  };

  if (notice) {
    notice.kind = 'gift_upgraded';
    notice.gift = giftPayload;
  } else {
    notice = {
      id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sender: helpers.normHandle(user.login),
      receiver: helpers.normHandle(user.login),
      system: true,
      kind: 'gift_upgraded',
      gift: giftPayload,
      createdAt: new Date().toISOString(),
      timestamp: Date.now(),
      read: true,
    };
    doc.directMessages.push(notice);
  }

  db.save();
  ws.invalidate('users', { logins: [helpers.normHandle(user.login)], action: 'gift_upgraded' });
  ws.invalidate('directMessages', { participants: [helpers.normHandle(user.login)], action: 'gift_upgraded' }, {
    logins: [user.login],
  });

  helpers.addAuditLog(user.login, 'gift_upgrade', giftRec.itemId,
    `${upgrade.title} model=${upgrade.model.name} backdrop=${upgrade.backdrop.name}`);

  log.info(`gift upgraded: ${helpers.normHandle(user.login)} -> ${upgrade.title} `
    + `(${upgrade.model.name} / ${upgrade.backdrop.name} / ${upgrade.pattern.name})`);

  ws.sendToLogins([helpers.normHandle(user.login)], {
    type: 'direct_message',
    message: notice,
  });

  return res.json({
    success: true,
    upgrade,
    user: helpers.sanitizeSelf(user),
  });
});

/**
 * Transfer an owned NFT gift to another user for 25 points / stars.
 */
router.post('/gifts/transfer', requireAuth, rateLimit.write(), async (req, res) => {
  const doc = db.get();
  const sender = req.user;
  const giftId = String(req.body.giftId || '').trim();
  const recipientHandle = helpers.normHandle(req.body.recipient || req.body.receiver || '');

  if (!giftId) return badRequest(res, 'Укажите ID подарка для передачи');
  if (!recipientHandle) return badRequest(res, 'Укажите получателя');
  if (recipientHandle === helpers.normHandle(sender.login)) {
    return badRequest(res, 'Нельзя передать подарок самому себе');
  }

  const recipient = helpers.findUserByLogin(recipientHandle);
  if (!recipient) return notFound(res, 'Получатель не найден');

  // Find owned gift in sender's receivedGifts or inventory
  const giftRec = gifts.findOwnedGift(sender, giftId);
  if (!giftRec) return notFound(res, 'Подарок не найден в вашем инвентаре');

  if (isGiftListedOnMarket(sender, giftRec.id)) {
    return badRequest(res, 'Сначала снимите NFT подарок с маркета');
  }

  // Check if gift is an NFT gift (or upgraded collectible)
  const shopItem = doc.shop_items.find((i) => i.id === giftRec.itemId) || null;
  const isNft = Boolean(giftRec.upgrade || (shopItem && (shopItem.isNft || shopItem.category === 'nft_gift')));
  if (!isNft) {
    return badRequest(res, 'Передавать можно только NFT подарки!');
  }

  const TRANSFER_FEE = 25;
  const balance = helpers.toInt(sender.points, 0);
  if (balance < TRANSFER_FEE) {
    return badRequest(
      res,
      `Недостаточно звёзд / nights. Требуется: ${TRANSFER_FEE}, ваш баланс: ${balance}`,
    );
  }

  // Deduct 25 stars/nights fee from sender
  sender.points = balance - TRANSFER_FEE;

  // Remove gift from sender's receivedGifts and inventory
  if (Array.isArray(sender.receivedGifts)) {
    sender.receivedGifts = sender.receivedGifts.filter((g) => String(g.id) !== String(giftId) && String(g.id) !== String(giftRec.id));
  }
  if (Array.isArray(sender.inventory)) {
    const idx = sender.inventory.indexOf(giftRec.itemId);
    if (idx !== -1) sender.inventory.splice(idx, 1);
  }

  // Add gift to recipient's receivedGifts and inventory
  if (!Array.isArray(recipient.receivedGifts)) recipient.receivedGifts = [];
  if (!Array.isArray(recipient.inventory)) recipient.inventory = [];

  const transferredGift = {
    ...giftRec,
    id: giftRec.id || `gift_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    senderLogin: sender.login,
    senderName: sender.name || sender.login,
    senderAvatar: sender.avatarImg || '',
    transferredAt: new Date().toISOString(),
    timestamp: Date.now(),
  };

  recipient.receivedGifts.push(transferredGift);
  recipient.inventory.push(transferredGift.itemId);

  if (!Array.isArray(sender.sentGifts)) sender.sentGifts = [];
  sender.sentGifts.push({ ...transferredGift, recipient: recipient.login });

  // Create DM service message for both users
  const senderName = sender.name || sender.login;
  const recipientName = recipient.name || recipient.login;
  const headerText = `Подарок отправлен @${sender.login} пользователю @${recipient.login}`;

  const serviceMsg = {
    id: `sys_transfer_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    sender: helpers.normHandle(sender.login),
    receiver: helpers.normHandle(recipient.login),
    system: true,
    kind: 'gift_transfer',
    headerText,
    gift: {
      giftId: transferredGift.id,
      itemId: transferredGift.itemId,
      name: transferredGift.upgrade ? (transferredGift.upgrade.title || transferredGift.name || 'NFT Подарок') : (transferredGift.name || 'NFT Подарок'),
      price: TRANSFER_FEE,
      upgrade: transferredGift.upgrade,
      img: (transferredGift.upgrade && transferredGift.upgrade.img) || transferredGift.img,
      tgs: (transferredGift.upgrade && transferredGift.upgrade.tgs) || transferredGift.tgs,
      jsonUrl: (transferredGift.upgrade && transferredGift.upgrade.jsonUrl) || transferredGift.jsonUrl,
      senderLogin: sender.login,
      senderName: senderName,
      recipientLogin: recipient.login,
      recipientName: recipientName,
    },
    createdAt: new Date().toISOString(),
    read: false,
  };

  doc.directMessages.push(serviceMsg);
  db.save();
  ws.invalidate('users', {
    logins: [helpers.normHandle(sender.login), helpers.normHandle(recipient.login)],
    action: 'gift_transferred',
  });
  ws.invalidate('directMessages', {
    participants: [helpers.normHandle(sender.login), helpers.normHandle(recipient.login)],
    action: 'gift_transferred',
  }, { logins: [sender.login, recipient.login] });

  helpers.addAuditLog(sender.login, 'gift_transfer', giftRec.itemId,
    `recipient=${recipient.login} fee=${TRANSFER_FEE}`);

  log.info(`gift transferred: ${helpers.normHandle(sender.login)} -> ${helpers.normHandle(recipient.login)} (${giftRec.itemId})`);

  // Notify WebSocket listeners for both users so their DMs update in real-time
  ws.deliverDirectMessage(serviceMsg);
  ws.sendToLogins([helpers.normHandle(recipient.login), helpers.normHandle(sender.login)], {
    type: 'direct_message',
    message: serviceMsg,
  });

  return res.json({
    success: true,
    message: 'NFT Подарок успешно передан!',
    transfer: serviceMsg,
    user: helpers.sanitizeSelf(sender),
  });
});

module.exports = router;
module.exports.COSMETICS = COSMETICS;
