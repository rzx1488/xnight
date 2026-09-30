'use strict';

/**
 * XNIGHT v1.31.2 Username + NFT Gift Market
 *
 * Sellable:
 * - Alias
 * - NFT Username
 * - NFT Gift
 *
 * A listed NFT gift remains owned by the seller until purchase,
 * but is suppressed from normal profile payloads by lib/helpers.js.
 */

const express = require('express');

const db = require('../lib/db');
const helpers = require('../lib/helpers');
const ws = require('../lib/websocket');
const config = require('../lib/config');

const { requireAuth } = require('../lib/middleware/auth');
const rateLimit = require('../lib/middleware/rateLimit');
const { badRequest, notFound } = require('../lib/middleware/errors');

const router = express.Router();

const MIN_PRICE = 1;
const MAX_PRICE = 1000000000;
const MAX_LISTINGS_PER_USER = 256;


function userId(user) {
  return String(
    user && user.id != null
      ? user.id
      : '',
  );
}


function nftName(item) {
  return helpers.normHandle(
    item && typeof item === 'object'
      ? item.name
      : item,
  );
}


function aliasesOf(user) {
  return (
    Array.isArray(user && user.aliases)
      ? user.aliases
      : []
  )
    .map((value) => helpers.normHandle(value))
    .filter(Boolean);
}


function nftsOf(user) {
  return Array.isArray(user && user.nftUsernames)
    ? user.nftUsernames
    : [];
}


function receivedGiftsOf(user) {
  return Array.isArray(user && user.receivedGifts)
    ? user.receivedGifts
    : [];
}


function ensureListings(user) {
  if (!Array.isArray(user.usernameMarketListings)) {
    user.usernameMarketListings = [];
  }

  return user.usernameMarketListings;
}


function ownsAlias(user, handle) {
  return aliasesOf(user).includes(
    helpers.normHandle(handle),
  );
}


function nftIndex(user, handle) {
  const target = helpers.normHandle(handle);

  return nftsOf(user).findIndex(
    (item) => nftName(item) === target,
  );
}


function ownsNft(user, handle) {
  return nftIndex(user, handle) >= 0;
}


function giftIndex(user, giftId) {
  const target = String(
    giftId == null ? '' : giftId
  ).trim();

  if (!target) return -1;

  return receivedGiftsOf(user).findIndex(
    (gift) =>
      String(gift && gift.id || '') === target,
  );
}


function ownedGift(user, giftId) {
  const index = giftIndex(user, giftId);

  return index >= 0
    ? receivedGiftsOf(user)[index]
    : null;
}


function shopItemFor(doc, gift) {
  if (!gift) return null;

  return (
    Array.isArray(doc.shop_items)
      ? doc.shop_items
      : []
  ).find(
    (item) =>
      String(item && item.id || '')
      === String(gift.itemId || ''),
  ) || null;
}


function isNftGift(doc, gift) {
  if (!gift) return false;

  if (gift.upgrade) {
    return true;
  }

  const item = shopItemFor(doc, gift);

  return Boolean(
    item
    && (
      item.isNft
      || String(item.category || '').toLowerCase()
        === 'nft_gift'
    )
  );
}


function cleanPrice(value) {
  const number = Number(value);

  if (
    !Number.isSafeInteger(number)
    || number < MIN_PRICE
    || number > MAX_PRICE
  ) {
    return null;
  }

  return number;
}


function giftSnapshot(doc, gift) {
  if (!gift) return null;

  const item = shopItemFor(doc, gift);
  const upgrade =
    gift.upgrade
    && typeof gift.upgrade === 'object'
      ? gift.upgrade
      : null;

  const model =
    upgrade
    && upgrade.model
    && typeof upgrade.model === 'object'
      ? upgrade.model
      : null;

  const backdrop =
    upgrade
    && upgrade.backdrop
    && typeof upgrade.backdrop === 'object'
      ? upgrade.backdrop
      : null;

  const pattern =
    upgrade
    && upgrade.pattern
    && typeof upgrade.pattern === 'object'
      ? upgrade.pattern
      : null;

  return {
    id: String(gift.id || ''),
    itemId: String(gift.itemId || ''),

    name:
      (upgrade && upgrade.title)
      || gift.name
      || (item && item.name)
      || 'NFT Подарок',

    number:
      upgrade && upgrade.number != null
        ? upgrade.number
        : null,

    slug:
      upgrade && upgrade.slug
        ? String(upgrade.slug)
        : null,

    model: model
      ? {
          name: model.name || null,
          tier: model.tier || null,
          rarityPercent:
            model.rarityPercent != null
              ? model.rarityPercent
              : null,
        }
      : null,

    backdrop: backdrop
      ? {
          name: backdrop.name || null,
          tier: backdrop.tier || null,
          centerColor: backdrop.centerColor || null,
          edgeColor: backdrop.edgeColor || null,
          patternColor: backdrop.patternColor || null,
          textColor: backdrop.textColor || null,
        }
      : null,

    pattern: pattern
      ? {
          name: pattern.name || null,
          tier: pattern.tier || null,
          symbolUrl:
            pattern.symbolUrl
            || pattern.symbol
            || null,
        }
      : null,

    img:
      (upgrade && upgrade.img)
      || gift.img
      || (item && item.img)
      || null,

    tgs:
      (upgrade && upgrade.tgs)
      || gift.tgs
      || (item && item.tgs)
      || null,

    jsonUrl:
      (upgrade && upgrade.jsonUrl)
      || gift.jsonUrl
      || (item && item.jsonUrl)
      || null,
  };
}


function ownsListedAsset(doc, user, listing) {
  if (!user || !listing) return false;

  if (listing.type === 'gift') {
    const gift = ownedGift(
      user,
      listing.giftId,
    );

    return Boolean(
      gift
      && isNftGift(doc, gift)
    );
  }

  const handle =
    helpers.normHandle(listing.handle);

  if (!handle) return false;

  if (
    helpers.normHandle(user.login)
    === handle
  ) {
    return false;
  }

  if (listing.type === 'alias') {
    return ownsAlias(user, handle);
  }

  if (listing.type === 'nft') {
    return ownsNft(user, handle);
  }

  return false;
}


function userOwnsAnyHandle(user, handle) {
  const target =
    helpers.normHandle(handle);

  if (!target || !user) return false;

  if (
    helpers.normHandle(user.login)
    === target
  ) {
    return true;
  }

  if (aliasesOf(user).includes(target)) {
    return true;
  }

  return nftsOf(user).some(
    (item) => nftName(item) === target,
  );
}


function findListing(doc, listingId) {
  const target = String(
    listingId == null
      ? ''
      : listingId,
  ).trim();

  if (!target) return null;

  for (const seller of doc.users) {
    const listings =
      ensureListings(seller);

    const index = listings.findIndex(
      (listing) =>
        String(listing && listing.id || '')
        === target,
    );

    if (index >= 0) {
      return {
        seller,
        listings,
        index,
        listing: listings[index],
      };
    }
  }

  return null;
}


function listingPublicView(
  doc,
  listing,
  seller,
  viewer,
) {
  const sellerId =
    userId(seller);

  const viewerId =
    userId(viewer);

  const base = {
    id: String(listing.id),
    type: listing.type,
    price: helpers.toInt(
      listing.price,
      0,
    ),
    createdAt:
      listing.createdAt || null,

    sellerId,
    sellerLogin: seller.login,
    sellerName:
      seller.name || seller.login,

    sellerAvatar:
      seller.avatarImg
      || seller.avatar
      || '',

    sellerVerified: Boolean(
      seller.isVerified
      || seller.isRedVerified,
    ),

    isMine: Boolean(
      sellerId
      && viewerId
      && sellerId === viewerId
    ),
  };

  if (listing.type === 'gift') {
    const gift = ownedGift(
      seller,
      listing.giftId,
    );

    return {
      ...base,
      gift:
        giftSnapshot(
          doc,
          gift,
        )
        || listing.gift
        || null,
    };
  }

  return {
    ...base,
    handle:
      helpers.normHandle(
        listing.handle,
      ),
  };
}


function pruneInvalidListings(doc) {
  let changed = false;

  for (const seller of doc.users) {
    const current =
      ensureListings(seller);

    const valid = current.filter(
      (listing) =>
        listing
        && listing.id
        && ['nft', 'gift']
          .includes(listing.type)
        && cleanPrice(listing.price) != null
        && ownsListedAsset(
          doc,
          seller,
          listing,
        ),
    );

    if (
      valid.length
      !== current.length
    ) {
      seller.usernameMarketListings =
        valid;

      changed = true;
    }
  }

  if (changed) {
    db.save();
  }
}


function collectPublicListings(
  doc,
  viewer,
) {
  pruneInvalidListings(doc);

  const rows = [];

  for (const seller of doc.users) {
    for (
      const listing
      of ensureListings(seller)
    ) {
      if (
        !ownsListedAsset(
          doc,
          seller,
          listing,
        )
      ) {
        continue;
      }

      rows.push(
        listingPublicView(
          doc,
          listing,
          seller,
          viewer,
        ),
      );
    }
  }

  rows.sort(
    (a, b) =>
      new Date(
        b.createdAt || 0
      ).getTime()
      - new Date(
        a.createdAt || 0
      ).getTime(),
  );

  return rows;
}


function selfMarketView(
  doc,
  user,
) {
  const listings =
    ensureListings(user).filter(
      (listing) =>
        ownsListedAsset(
          doc,
          user,
          listing,
        ),
    );

  const listedAlias = new Set();
  const listedNft = new Set();
  const listedGift = new Set();

  for (const listing of listings) {
    if (listing.type === 'alias') {
      listedAlias.add(
        helpers.normHandle(
          listing.handle,
        ),
      );
    }

    if (listing.type === 'nft') {
      listedNft.add(
        helpers.normHandle(
          listing.handle,
        ),
      );
    }

    if (listing.type === 'gift') {
      listedGift.add(
        String(
          listing.giftId || ''
        ),
      );
    }
  }

  const aliases =
    aliasesOf(user).filter(
      (handle) =>
        !listedAlias.has(handle),
    );

  const nfts =
    nftsOf(user)
      .map((item) => ({
        name: nftName(item),
      }))
      .filter(
        (item) =>
          item.name
          && !listedNft.has(
            item.name,
          ),
      );

  const gifts =
    receivedGiftsOf(user)
      .filter(
        (gift) =>
          gift
          && gift.id
          && isNftGift(doc, gift)
          && !listedGift.has(
            String(gift.id),
          ),
      )
      .map(
        (gift) =>
          giftSnapshot(
            doc,
            gift,
          ),
      )
      .filter(Boolean);

  return {
    id: userId(user),
    login: user.login,
    name:
      user.name || user.login,

    avatar:
      user.avatarImg
      || user.avatar
      || '',

    points:
      helpers.toInt(
        user.points,
        0,
      ),

    aliases,
    nfts,
    gifts,
  };
}


// ------------------------------------------------------------
// GET MARKET
// ------------------------------------------------------------

router.get(
  '/username-market',
  requireAuth,
  (req, res) => {
    const doc = db.get();

    return res.json({
      success: true,

      listings:
        collectPublicListings(
          doc,
          req.user,
        ),

      self:
        selfMarketView(
          doc,
          req.user,
        ),
    });
  },
);


// ------------------------------------------------------------
// CREATE LISTING
// ------------------------------------------------------------

router.post(
  '/username-market/list',
  requireAuth,
  rateLimit.write(),
  (req, res) => {
    const doc = db.get();
    const seller = req.user;

    const type = String(
      req.body
      && req.body.type
      || '',
    ).toLowerCase();

    const price =
      cleanPrice(
        req.body
        && req.body.price,
      );

    // Only NFT usernames and NFT gifts are traded. A plain username can be

    // turned into an NFT first (POST /username-market/mint).

    if (type === 'alias') {

      return badRequest(

        res,

        'Продавать можно только NFT-юзернеймы и NFT-подарки. Сначала преобразуйте юзернейм в NFT.',

      );

    }


    if (
      !['alias', 'nft', 'gift']
        .includes(type)
    ) {
      return badRequest(
        res,
        'Неподдерживаемый тип объявления',
      );
    }

    if (price == null) {
      return badRequest(
        res,
        `Цена должна быть от ${MIN_PRICE} до ${MAX_PRICE} nights`,
      );
    }

    const listings =
      ensureListings(seller);

    if (
      listings.length
      >= MAX_LISTINGS_PER_USER
    ) {
      return badRequest(
        res,
        'Достигнут лимит активных объявлений',
      );
    }


    // --------------------------------------------------------
    // NFT GIFT
    // --------------------------------------------------------

    if (type === 'gift') {
      const giftId = String(
        req.body
        && req.body.giftId
        || '',
      ).trim();

      if (!giftId) {
        return badRequest(
          res,
          'Выберите NFT подарок',
        );
      }

      const gift =
        ownedGift(
          seller,
          giftId,
        );

      if (!gift) {
        return notFound(
          res,
          'Подарок не найден в вашем профиле',
        );
      }

      if (
        !isNftGift(
          doc,
          gift,
        )
      ) {
        return badRequest(
          res,
          'На маркет можно выставлять только NFT подарки',
        );
      }

      const duplicate =
        listings.find(
          (listing) =>
            listing
            && listing.type === 'gift'
            && String(
              listing.giftId || ''
            ) === giftId,
        );

      if (duplicate) {
        return badRequest(
          res,
          'Этот подарок уже выставлен на продажу',
        );
      }

      const listing = {
        id:
          `market_${Date.now()}_`
          + Math.random()
            .toString(36)
            .slice(2, 9),

        type: 'gift',
        giftId,
        itemId:
          String(gift.itemId || ''),

        gift:
          giftSnapshot(
            doc,
            gift,
          ),

        price,

        sellerId:
          userId(seller),

        sellerLogin:
          seller.login,

        createdAt:
          new Date().toISOString(),

        timestamp:
          Date.now(),
      };

      listings.push(listing);

      db.save();

      ws.invalidate(
        'users',
        {
          logins: [
            helpers.normHandle(
              seller.login,
            ),
          ],
          action:
            'market_gift_listed',
        },
      );

      return res.json({
        success: true,

        listing:
          listingPublicView(
            doc,
            listing,
            seller,
            seller,
          ),

        self:
          selfMarketView(
            doc,
            seller,
          ),
      });
    }


    // --------------------------------------------------------
    // USERNAME
    // --------------------------------------------------------

    const handle =
      helpers.normHandle(
        req.body
        && req.body.handle,
      );

    if (!handle) {
      return badRequest(
        res,
        'Укажите юзернейм',
      );
    }

    if (
      helpers.normHandle(
        seller.login,
      ) === handle
    ) {
      return badRequest(
        res,
        'Основной логин продавать нельзя',
      );
    }

    if (
      type === 'alias'
      && !ownsAlias(
        seller,
        handle,
      )
    ) {
      return badRequest(
        res,
        `Alias @${handle} вам не принадлежит`,
      );
    }

    if (
      type === 'nft'
      && !ownsNft(
        seller,
        handle,
      )
    ) {
      return badRequest(
        res,
        `NFT Username @${handle} вам не принадлежит`,
      );
    }

    const duplicate =
      listings.find(
        (listing) =>
          listing
          && listing.type === type
          && helpers.normHandle(
            listing.handle,
          ) === handle,
      );

    if (duplicate) {
      return badRequest(
        res,
        `@${handle} уже выставлен на продажу`,
      );
    }

    const listing = {
      id:
        `market_${Date.now()}_`
        + Math.random()
          .toString(36)
          .slice(2, 9),

      type,
      handle,
      price,

      sellerId:
        userId(seller),

      sellerLogin:
        seller.login,

      createdAt:
        new Date().toISOString(),

      timestamp:
        Date.now(),
    };

    listings.push(listing);

    db.save();

    ws.invalidate(
      'users',
      {
        logins: [
          helpers.normHandle(
            seller.login,
          ),
        ],
        action:
          'username_market_listed',
      },
    );

    return res.json({
      success: true,

      listing:
        listingPublicView(
          doc,
          listing,
          seller,
          seller,
        ),

      self:
        selfMarketView(
          doc,
          seller,
        ),
    });
  },
);


// ------------------------------------------------------------
// CANCEL
// ------------------------------------------------------------

router.post(
  '/username-market/cancel',
  requireAuth,
  rateLimit.write(),
  (req, res) => {
    const doc = db.get();

    const found =
      findListing(
        doc,
        req.body
        && req.body.listingId,
      );

    if (!found) {
      return notFound(
        res,
        'Объявление не найдено',
      );
    }

    if (
      userId(found.seller)
      !== userId(req.user)
    ) {
      return badRequest(
        res,
        'Можно снять только своё объявление',
      );
    }

    const removed =
      found.listing;

    found.listings.splice(
      found.index,
      1,
    );

    db.save();

    ws.invalidate(
      'users',
      {
        logins: [
          helpers.normHandle(
            req.user.login,
          ),
        ],
        action:
          removed
          && removed.type === 'gift'
            ? 'market_gift_cancelled'
            : 'username_market_cancelled',
      },
    );

    return res.json({
      success: true,

      self:
        selfMarketView(
          doc,
          req.user,
        ),
    });
  },
);


// ------------------------------------------------------------
// BUY
// ------------------------------------------------------------

router.post(
  '/username-market/buy',
  requireAuth,
  rateLimit.write(),
  (req, res) => {
    const doc = db.get();
    const buyer = req.user;

    const found =
      findListing(
        doc,
        req.body
        && req.body.listingId,
      );

    if (!found) {
      return notFound(
        res,
        'Объявление уже недоступно',
      );
    }

    const {
      seller,
      listing,
    } = found;

    if (listing.type === 'alias') {
      return badRequest(res, 'Это объявление больше недоступно: продаются только NFT-юзернеймы');
    }

    if (
      userId(seller)
      === userId(buyer)
    ) {
      return badRequest(
        res,
        'Нельзя купить собственное объявление',
      );
    }

    if (
      !ownsListedAsset(
        doc,
        seller,
        listing,
      )
    ) {
      found.listings.splice(
        found.index,
        1,
      );

      db.save();

      return badRequest(
        res,
        'Продавец больше не владеет этим активом',
      );
    }

    const price =
      cleanPrice(
        listing.price,
      );

    if (price == null) {
      return badRequest(
        res,
        'Объявление повреждено',
      );
    }

    const balance =
      helpers.toInt(
        buyer.points,
        0,
      );

    if (balance < price) {
      return badRequest(
        res,
        `Недостаточно nights. Требуется: ${price}, ваш баланс: ${balance}`,
      );
    }


    // ========================================================
    // NFT GIFT SALE
    // ========================================================

    if (listing.type === 'gift') {
      const gift =
        ownedGift(
          seller,
          listing.giftId,
        );

      if (
        !gift
        || !isNftGift(
          doc,
          gift,
        )
      ) {
        return badRequest(
          res,
          'NFT подарок больше не принадлежит продавцу',
        );
      }

      const sellerGiftIndex =
        giftIndex(
          seller,
          gift.id,
        );

      if (sellerGiftIndex < 0) {
        return badRequest(
          res,
          'NFT подарок не найден',
        );
      }


      // Balance transfer.
      buyer.points =
        balance - price;

      seller.points =
        helpers.toInt(
          seller.points,
          0,
        ) + price;


      // Remove exact gift record.
      seller.receivedGifts.splice(
        sellerGiftIndex,
        1,
      );


      // Remove exactly one corresponding inventory occurrence.
      if (
        Array.isArray(
          seller.inventory,
        )
      ) {
        const inventoryIndex =
          seller.inventory.findIndex(
            (itemId) =>
              String(itemId)
              === String(gift.itemId),
          );

        if (inventoryIndex >= 0) {
          seller.inventory.splice(
            inventoryIndex,
            1,
          );
        }
      }


      // Remove stale private-hide key from seller.
      if (
        Array.isArray(
          seller.hiddenProfileGiftKeys,
        )
      ) {
        const key =
          `gift:${String(gift.id)}`;

        seller.hiddenProfileGiftKeys =
          seller.hiddenProfileGiftKeys
            .filter(
              (value) =>
                String(value) !== key,
            );
      }


      if (
        !Array.isArray(
          buyer.receivedGifts,
        )
      ) {
        buyer.receivedGifts = [];
      }

      if (
        !Array.isArray(
          buyer.inventory,
        )
      ) {
        buyer.inventory = [];
      }


      // Preserve original collectible data.
      const transferredGift = {
        ...gift,

        marketSellerLogin:
          seller.login,

        marketSellerName:
          seller.name
          || seller.login,

        marketPrice:
          price,

        marketPurchasedAt:
          new Date().toISOString(),

        transferredAt:
          new Date().toISOString(),

        timestamp:
          Date.now(),
      };

      buyer.receivedGifts.push(
        transferredGift,
      );

      buyer.inventory.push(
        transferredGift.itemId,
      );


      // Remove listing.
      seller.usernameMarketListings =
        ensureListings(seller)
          .filter(
            (row) =>
              String(
                row && row.id || ''
              )
              !== String(listing.id),
          );


      db.save();

      ws.invalidate(
        'users',
        {
          logins: [
            helpers.normHandle(
              buyer.login,
            ),
            helpers.normHandle(
              seller.login,
            ),
          ],

          action:
            'nft_gift_market_sale',
        },
      );


      return res.json({
        success: true,

        sale: {
          type: 'gift',
          price,

          gift:
            giftSnapshot(
              doc,
              transferredGift,
            ),

          sellerLogin:
            seller.login,

          buyerLogin:
            buyer.login,
        },

        self:
          selfMarketView(
            doc,
            buyer,
          ),
      });
    }


    // ========================================================
    // USERNAME SALE
    // ========================================================

    const handle =
      helpers.normHandle(
        listing.handle,
      );

    if (!handle) {
      return badRequest(
        res,
        'Объявление повреждено',
      );
    }

    if (
      userOwnsAnyHandle(
        buyer,
        handle,
      )
    ) {
      return badRequest(
        res,
        `@${handle} уже принадлежит вашему аккаунту`,
      );
    }

    let transferredNft = null;

    if (listing.type === 'alias') {
      if (
        !ownsAlias(
          seller,
          handle,
        )
      ) {
        return badRequest(
          res,
          'Alias больше не принадлежит продавцу',
        );
      }

      // v1.31.1:
      // Purchased Alias becomes NFT Username.
      transferredNft = {
        name: handle,
        price,
      };
    }


    if (listing.type === 'nft') {
      const index =
        nftIndex(
          seller,
          handle,
        );

      if (index < 0) {
        return badRequest(
          res,
          'NFT Username больше не принадлежит продавцу',
        );
      }

      transferredNft =
        nftsOf(seller)[index];
    }

    // The username card shows where, when and for how much it was bought.
    transferredNft = {
      ...(typeof transferredNft === 'object' && transferredNft !== null
        ? transferredNft
        : { name: String(transferredNft || handle) }),
      price,
      acquiredAt: new Date().toISOString(),
      market: 'XNight',
    };


    buyer.points =
      balance - price;

    seller.points =
      helpers.toInt(
        seller.points,
        0,
      ) + price;


    if (listing.type === 'alias') {
      seller.aliases =
        aliasesOf(seller)
          .filter(
            (value) =>
              value !== handle,
          );

      if (
        !Array.isArray(
          buyer.nftUsernames,
        )
      ) {
        buyer.nftUsernames = [];
      }

      buyer.nftUsernames.push(
        transferredNft,
      );
    }


    if (listing.type === 'nft') {
      const sellerIndex =
        nftIndex(
          seller,
          handle,
        );

      seller.nftUsernames.splice(
        sellerIndex,
        1,
      );

      if (
        !Array.isArray(
          buyer.nftUsernames,
        )
      ) {
        buyer.nftUsernames = [];
      }

      buyer.nftUsernames.push(
        transferredNft,
      );
    }


    seller.usernameMarketListings =
      ensureListings(seller)
        .filter(
          (row) =>
            String(row && row.id || '')
            !== String(listing.id),
        );


    db.save();

    ws.invalidate(
      'users',
      {
        logins: [
          helpers.normHandle(
            buyer.login,
          ),
          helpers.normHandle(
            seller.login,
          ),
        ],

        action:
          'username_market_sale',
      },
    );


    return res.json({
      success: true,

      sale: {
        type:
          listing.type,

        handle,
        price,

        sellerLogin:
          seller.login,

        buyerLogin:
          buyer.login,
      },

      self:
        selfMarketView(
          doc,
          buyer,
        ),
    });
  },
);


// ------------------------------------------------------------
// MINT: plain username -> NFT username
// ------------------------------------------------------------

router.get('/username-market/mint', requireAuth, (req, res) => {
  res.json({
    success: true,
    price: config.market.mintPrice,
    aliases: aliasesOf(req.user),
    balance: helpers.toInt(req.user.points, 0),
  });
});

router.post('/username-market/mint', requireAuth, rateLimit.write(), (req, res) => {
  const doc = db.get();
  const user = req.user;
  const handle = helpers.normHandle(req.body && req.body.handle);
  const price = config.market.mintPrice;

  if (!handle) return badRequest(res, 'Выберите юзернейм');
  if (handle === helpers.normHandle(user.login)) {
    return badRequest(res, 'Основной логин нельзя превратить в NFT');
  }
  if (!ownsAlias(user, handle)) return badRequest(res, `Юзернейм @${handle} вам не принадлежит`);
  if (ownsNft(user, handle)) return badRequest(res, `@${handle} уже NFT`);

  const balance = helpers.toInt(user.points, 0);
  if (balance < price) {
    return badRequest(res, `Недостаточно nights. Нужно ${price}, у вас ${balance}`);
  }

  user.points = balance - price;
  user.aliases = (Array.isArray(user.aliases) ? user.aliases : [])
    .filter((a) => helpers.normHandle(a) !== handle);
  if (!Array.isArray(user.nftUsernames)) user.nftUsernames = [];
  const minted = {
    name: handle,
    price,
    minted: true,
    mintedAt: new Date().toISOString(),
  };
  user.nftUsernames.push(minted);
  // A plain-username listing for this handle cannot stay on the market.
  user.usernameMarketListings = ensureListings(user)
    .filter((l) => !(l && l.type === 'alias' && helpers.normHandle(l.handle) === handle));

  helpers.addAuditLog(user.login, 'nft_mint', handle, `price=${price}`);
  db.save();
  ws.invalidate('users', { login: helpers.normHandle(user.login), action: 'nft_minted' });

  return res.json({
    success: true,
    nft: minted,
    user: helpers.sanitizeSelf(user),
  });
});

module.exports = router;
