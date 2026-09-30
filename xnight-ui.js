/**
 * XNight UI kit.
 *
 * Adds the pieces the monolithic app.html did not have:
 *   - an SVG icon set replacing the emoji glyphs (which rendered differently on
 *     every platform and could not be recoloured);
 *   - a confetti burst;
 *   - a purchase-confirmation dialog for the shop;
 *   - the gift upgrade flow (spin + reveal), modelled on Telegram WebK.
 *
 * Loaded before the application scripts; everything is exposed on `window`.
 */
(function () {
  'use strict';

  // =========================================================================
  // Icons
  //
  // Each entry is the inner markup of a 24x24 viewBox. `currentColor` is used
  // throughout so an icon inherits the surrounding text colour.
  // =========================================================================
  var PATHS = {
    gift: '<path fill="currentColor" d="M20 7h-2.18c.11-.31.18-.65.18-1a2.996 2.996 0 0 0-5.5-1.65l-.5.67-.5-.68C10.96 3.54 10.05 3 9 3 7.34 3 6 4.34 6 6c0 .35.07.69.18 1H4c-1.11 0-1.99.89-1.99 2L2 19c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V9c0-1.11-.89-2-2-2zM9 5c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm6 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zM4 19v-6h7v6H4zm16 0h-7v-6h7v6zm0-8H4V9h16v2z"/>',
    diamond: '<path fill="currentColor" d="M7.5 3h9l4.5 6-9 12L3 9l4.5-6zm.62 2L5.5 8.5h4.06L8.12 5zm3.13 0l1.5 3.5h1.5L15.75 5h-4.5zm5.25 0l1.5 3.5H21L18.5 5h-2zM5.7 10.5l4.55 6.06-1.9-6.06H5.7zm4.05 0l2.25 7.2 2.25-7.2h-4.5zm6.05 0l-1.9 6.06 4.55-6.06H15.8z"/>',
    star: '<path fill="currentColor" d="M12 2.5l2.9 6.05 6.6.86-4.85 4.6 1.2 6.54L12 17.4l-5.85 3.15 1.2-6.54L2.5 9.41l6.6-.86L12 2.5z"/>',
    search: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM16 16l5 5"/>',
    megaphone: '<path fill="currentColor" d="M3 10.5v3c0 .83.67 1.5 1.5 1.5H6l3.5 4.5c.3.4.9.13.9-.37V15h.6l7 3.5c.67.33 1.5-.15 1.5-.9V6.4c0-.75-.83-1.23-1.5-.9L11.1 9h-.6V4.87c0-.5-.6-.77-.9-.37L6.1 9H4.5c-.83 0-1.5.67-1.5 1.5zm17.5 1.5c0 1.2-.4 2.3-1.1 3.2l-.9-.9c.45-.65.7-1.45.7-2.3s-.25-1.65-.7-2.3l.9-.9c.7.9 1.1 2 1.1 3.2z"/>',
    clipboard: '<path fill="currentColor" d="M16 3h-1.2A2.8 2.8 0 0 0 12 1a2.8 2.8 0 0 0-2.8 2H8a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-4 0a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8zM16 20H8V5h1v1.5h6V5h1v15z"/><path fill="currentColor" d="M9.5 9.5h5v1.4h-5zM9.5 13h5v1.4h-5zM9.5 16.5h3v1.4h-3z"/>',
    plus: '<path fill="currentColor" d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/>',
    folder: '<path fill="currentColor" d="M4 4h5.2l2 2.5H20a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 4.5V18h16V8.5H4z"/>',
    coin: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path fill="currentColor" d="M12 7.2c-1.9 0-3.3 1-3.3 2.5 0 1.4 1.1 2 2.7 2.4 1.5.4 1.9.7 1.9 1.2 0 .6-.6 1-1.5 1-1 0-1.6-.4-1.7-1.1H8.4c.1 1.5 1.4 2.4 3 2.5V17h1.2v-1.3c1.9-.2 3-1.1 3-2.5 0-1.5-1.2-2.1-2.8-2.5-1.4-.4-1.8-.6-1.8-1.1 0-.5.5-.9 1.4-.9.9 0 1.5.4 1.6 1h1.6c-.1-1.4-1.2-2.3-2.8-2.5V6h-1.2v1.2z"/>',
    check: '<path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.5l5 5 10-11"/>',
    close: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/>',
    trash: '<path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zM6 8h12l-.9 12.1A2 2 0 0 1 15.1 22H8.9a2 2 0 0 1-2-1.9L6 8zm3.5 2.5v8h1.4v-8H9.5zm3.6 0v8h1.4v-8h-1.4z"/>',
    camera: '<path fill="currentColor" d="M9.4 4h5.2l1.2 2H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.2l1.2-2zM12 9a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zm0 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z"/>',
    upgrade: '<path fill="currentColor" d="M12 2.5l3.2 6.4 7 1-5.1 4.9 1.2 7-6.3-3.4-6.3 3.4 1.2-7L1.8 9.9l7-1L12 2.5z" opacity=".25"/><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M12 16V8m0 0l-3.2 3.2M12 8l3.2 3.2"/>',
    bookmark: '<path fill="currentColor" d="M6 2h12a1 1 0 0 1 1 1v18.2a.8.8 0 0 1-1.24.66L12 18.3l-5.76 3.56A.8.8 0 0 1 5 21.2V3a1 1 0 0 1 1-1z"/>',
    // The three collectible actions, after webk's gem_transfer_filled,
    // crown_filled and tag_alt_filled.
    transfer: '<path fill="currentColor" d="M8.6 2.6h6.8l3.1 4.2-6.5 8.4-6.5-8.4 3.1-4.2zm.7 2l-1.5 2h2.6l-.6-2h-.5zm2.2 0l.6 2h1.8l.6-2h-3zm4.2 0l-.6 2h2.6l-1.5-2h-.5zM7 8.6l3.4 4.4-1.3-4.4H7zm3.5 0l1.5 4.9 1.5-4.9h-3zm4.4 0l-1.3 4.4L17 8.6h-2.1z"/><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M4 19h13m0 0l-2.6-2.6M17 19l-2.6 2.6"/>',
    crown: '<path fill="currentColor" d="M3 8.2c.7 0 1.3.6 1.3 1.3 0 .3-.1.6-.3.9l2.3 1.4 2.9-4.2a1.35 1.35 0 0 1 1.3-2.4 1.35 1.35 0 0 1 1.2 2.4l2.9 4.2 2.3-1.4c-.2-.3-.3-.6-.3-.9 0-.7.6-1.3 1.3-1.3S20 8.8 20 9.5c0 .6-.4 1.1-1 1.3l-1.2 6.1c-.1.6-.6 1-1.2 1H7.4c-.6 0-1.1-.4-1.2-1L5 10.8c-.6-.2-1-.7-1-1.3 0-.7.6-1.3 1.3-1.3H3zm3.3 12h11.4v1.5H6.3v-1.5z"/>',
    tag: '<path fill="currentColor" d="M11.6 2.4a2 2 0 0 1 1.42.59l8 8a2 2 0 0 1 0 2.83l-7.2 7.2a2 2 0 0 1-2.83 0l-8-8A2 2 0 0 1 2.4 11.6l.6-7.2a2 2 0 0 1 1.83-1.83l6.77-.17zM7.9 6.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z"/>',
    next: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>',
  };

  var Icon = {
    /** Returns standalone SVG markup for an icon. */
    svg: function (name, size, color) {
      var inner = PATHS[name];
      if (!inner) return '';
      var px = size || 20;
      var style = 'width:' + px + 'px;height:' + px + 'px;'
        + 'display:inline-block;vertical-align:middle;flex-shrink:0;'
        + (color ? 'color:' + color + ';' : '');
      return '<svg class="xnight-icon xnight-icon-' + name + '" viewBox="0 0 24 24" '
        + 'aria-hidden="true" focusable="false" style="' + style + '">' + inner + '</svg>';
    },

    has: function (name) { return Object.prototype.hasOwnProperty.call(PATHS, name); },
    names: function () { return Object.keys(PATHS); },

    /**
     * Replaces `<i data-xnight-icon="gift" data-size="18">` placeholders with real
     * SVG. Lets the static markup in app.html stay readable.
     */
    hydrate: function (root) {
      var scope = root || document;
      var nodes = scope.querySelectorAll('[data-xnight-icon]');
      for (var i = 0; i < nodes.length; i += 1) {
        var el = nodes[i];
        var name = el.getAttribute('data-xnight-icon');
        if (!Icon.has(name)) continue;
        var size = Number(el.getAttribute('data-size')) || 20;
        var color = el.getAttribute('data-color') || '';
        var tmp = document.createElement('span');
        tmp.innerHTML = Icon.svg(name, size, color);
        var svg = tmp.firstChild;
        if (svg) el.parentNode.replaceChild(svg, el);
      }
    },
  };

  window.XNightIcon = Icon;

  // =========================================================================
  // Confetti
  //
  // Canvas-based so a few hundred particles do not create a few hundred DOM
  // nodes. One canvas is reused for the lifetime of the page.
  // =========================================================================
  var confettiCanvas = null;
  var confettiCtx = null;
  var confettiParticles = [];
  var confettiRunning = false;

  var CONFETTI_COLORS = [
    '#1d9bf0', '#8b5cf6', '#ec4899', '#f59e0b',
    '#10b981', '#ef4444', '#facc15', '#38bdf8',
  ];

  function ensureConfettiCanvas() {
    if (confettiCanvas) return;
    confettiCanvas = document.createElement('canvas');
    confettiCanvas.className = 'xnight-confetti-canvas';
    document.body.appendChild(confettiCanvas);
    confettiCtx = confettiCanvas.getContext('2d');
    resizeConfettiCanvas();
    window.addEventListener('resize', resizeConfettiCanvas, { passive: true });
  }

  function resizeConfettiCanvas() {
    if (!confettiCanvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    confettiCanvas.width = window.innerWidth * dpr;
    confettiCanvas.height = window.innerHeight * dpr;
    confettiCanvas.style.width = window.innerWidth + 'px';
    confettiCanvas.style.height = window.innerHeight + 'px';
    confettiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnConfetti(originX, originY, count) {
    ensureConfettiCanvas();
    var n = count || 130;
    for (var i = 0; i < n; i += 1) {
      var angle = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.4;
      var speed = 5 + Math.random() * 9;
      confettiParticles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4,
        size: 5 + Math.random() * 6,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.35,
        life: 1,
        decay: 0.008 + Math.random() * 0.008,
        square: Math.random() > 0.35,
      });
    }
    if (!confettiRunning) {
      confettiRunning = true;
      requestAnimationFrame(stepConfetti);
    }
  }

  function stepConfetti() {
    if (!confettiCtx) { confettiRunning = false; return; }

    confettiCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    var alive = 0;
    for (var i = 0; i < confettiParticles.length; i += 1) {
      var p = confettiParticles[i];
      if (p.life <= 0) continue;

      p.vy += 0.28;          // gravity
      p.vx *= 0.99;          // drag
      p.vy *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      p.life -= p.decay;
      if (p.life <= 0 || p.y > window.innerHeight + 40) { p.life = 0; continue; }
      alive += 1;

      confettiCtx.save();
      confettiCtx.globalAlpha = Math.max(0, Math.min(1, p.life));
      confettiCtx.translate(p.x, p.y);
      confettiCtx.rotate(p.rot);
      confettiCtx.fillStyle = p.color;
      if (p.square) {
        confettiCtx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      } else {
        confettiCtx.beginPath();
        confettiCtx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2);
        confettiCtx.fill();
      }
      confettiCtx.restore();
    }

    if (alive === 0) {
      confettiParticles.length = 0;
      confettiRunning = false;
      confettiCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      return;
    }

    if (confettiParticles.length > 900) {
      confettiParticles = confettiParticles.filter(function (p) { return p.life > 0; });
    }
    requestAnimationFrame(stepConfetti);
  }

  /** Bursts confetti from the centre of an element, or the viewport centre. */
  function celebrate(anchorEl, count) {
    var x = window.innerWidth / 2;
    var y = window.innerHeight / 2.6;
    if (anchorEl && anchorEl.getBoundingClientRect) {
      var r = anchorEl.getBoundingClientRect();
      if (r.width || r.height) {
        x = r.left + r.width / 2;
        y = r.top + r.height / 2;
      }
    }
    spawnConfetti(x, y, count);
  }

  window.XNightConfetti = { celebrate: celebrate, burst: spawnConfetti };

  // =========================================================================
  // Purchase confirmation
  //
  // The shop used to buy on a single click and then swap the price for a tick,
  // which read as "the price changed" rather than "you bought it".
  // =========================================================================
  var purchaseState = null;

  function buildPurchaseModal() {
    if (document.getElementById('xnightPurchaseModal')) return;

    var el = document.createElement('div');
    el.id = 'xnightPurchaseModal';
    el.className = 'xnight-modal-overlay';
    el.innerHTML = ''
      + '<div class="xnight-modal-card" role="dialog" aria-modal="true">'
      + '  <button class="xnight-modal-close" type="button" aria-label="Закрыть"'
      + '          onclick="XNightPurchase.close()">' + Icon.svg('close', 18) + '</button>'
      + '  <div class="xnight-purchase-art">'
      + '    <div class="xnight-purchase-glow"></div>'
      + '    <img id="xnightPurchaseImg" alt="">'
      // A host, not a `lottie-player`: the player is created and mounted only
      // once the custom element is defined, so a cold page load cannot leave a
      // half-initialised player showing the library's warning glyph.
      + '    <div class="xnight-purchase-anim" id="xnightPurchaseLottie"></div>'
      + '  </div>'
      + '  <div class="xnight-purchase-title" id="xnightPurchaseTitle">Подтверждение</div>'
      + '  <div class="xnight-purchase-sub" id="xnightPurchaseSub"></div>'
      + '  <div class="xnight-purchase-rows" id="xnightPurchaseRows"></div>'
      + '  <div class="xnight-purchase-comment-wrap" id="xnightPurchaseCommentWrap">'
      + '    <textarea id="xnightPurchaseComment" maxlength="200"'
      + '              placeholder="Комментарий к подарку (необязательно)"></textarea>'
      + '  </div>'
      + '  <div class="xnight-purchase-error" id="xnightPurchaseError"></div>'
      + '  <div class="xnight-purchase-actions">'
      + '    <button type="button" class="xnight-btn-ghost" onclick="XNightPurchase.close()">Отмена</button>'
      + '    <button type="button" class="xnight-btn-primary" id="xnightPurchaseConfirm">Подтвердить</button>'
      + '  </div>'
      + '</div>';
    document.body.appendChild(el);

    el.addEventListener('click', function (e) {
      if (e.target === el) closePurchase();
    });
  }

  function row(label, value, accent) {
    return '<div class="xnight-purchase-row">'
      + '<span>' + label + '</span>'
      + '<strong' + (accent ? ' class="accent"' : '') + '>' + value + '</strong>'
      + '</div>';
  }

  /**
   * Shows the gift's artwork in the purchase dialog: the animation when there is
   * one, the still otherwise.
   *
   * `lottie-player` comes from a CDN, so on a cold page load the tag in this
   * dialog's markup is still an unknown element. It was handed a URL directly,
   * which fails twice over: `load()` does not exist yet, and even once it does,
   * passing a URL where the player expects animation data leaves it in its Error
   * state — drawn as the library's warning glyph. So the animation is fetched and
   * mounted through XNightSticker, which waits for the element to become a real
   * player and falls back to the still if it never does.
   */
  function showPurchaseArt(img, lottie, item) {
    if (!img || !lottie) return;

    var showStill = function () {
      lottie.style.display = 'none';
      img.style.display = 'block';
      img.src = item.img || '';
    };

    if (!(item.tgs || item.jsonUrl) || !window.XNightSticker) {
      showStill();
      return;
    }

    img.style.display = 'none';
    lottie.style.display = 'block';

    window.XNightSticker.prefetch(item.jsonUrl, item.tgs).then(function (data) {
      if (!data) return showStill();
      return window.XNightSticker.mount(lottie, data, 112, false, {}).then(function (player) {
        if (!player) showStill();
      });
    }).catch(showStill);
  }

  /**
   * Opens the confirmation dialog.
   *
   * @param {object} opts
   *   item        shop item being bought
   *   recipient   handle receiving it, or null for self
   *   balance     the buyer's current balance
   *   allowComment whether to show the comment field
   *   price       overrides the item's own price (gift transfers cost a flat fee)
   *   title       overrides the dialog heading
   *   recipientLabel overrides the "Получатель" row label
   *   confirmLabel   overrides the confirm button's text
   *   onConfirm   async (comment) => ({ ok, error })
   */
  function openPurchase(opts) {
    buildPurchaseModal();

    var item = opts.item || {};
    // A transfer's cost is a flat fee that has nothing to do with what the gift
    // originally sold for, so an explicit price wins over the item's.
    var price = Number(opts.price != null ? opts.price : (item.price || 0));
    var balance = Number(opts.balance || 0);
    var isSelf = !opts.recipient;
    var enough = balance >= price;

    purchaseState = { opts: opts, price: price, busy: false };

    var img = document.getElementById('xnightPurchaseImg');
    var lottie = document.getElementById('xnightPurchaseLottie');
    showPurchaseArt(img, lottie, item);

    function tr(key, def) {
      if (typeof window !== 'undefined' && typeof window.getTranslation === 'function') {
        return window.getTranslation(key, def);
      }
      return def;
    }

    var itemName = item.name || tr('giftNameDefault', 'Подарок');
    if (/Original Gift/i.test(itemName)) {
      itemName = tr('defaultGiftName', 'Коллекционный подарок');
    }

    document.getElementById('xnightPurchaseTitle').textContent = opts.title
      || (isSelf ? tr('buyGiftTitle', 'Купить подарок') : tr('sendGiftTitle', 'Отправить подарок'));

    document.getElementById('xnightPurchaseSub').textContent = itemName;

    var rows = '';
    if (!isSelf) {
      rows += row(opts.recipientLabel || tr('recipientLabel', 'Получатель'), '@' + escapeText(opts.recipient));
    }
    rows += row(tr('costLabel', 'Стоимость'), price + ' nights', true);
    rows += row(tr('yourBalanceLabel', 'Ваш баланс'), balance + ' nights');
    if (Number(item.maxSupply) > 0) {
      rows += row(tr('supplyLabel', 'Тираж'), (item.soldCount || 0) + ' / ' + item.maxSupply);
    }
    if (enough) rows += row(tr('remainingLabel', 'Останется'), (balance - price) + ' nights');
    document.getElementById('xnightPurchaseRows').innerHTML = rows;

    var commentInput = document.getElementById('xnightPurchaseComment');
    if (commentInput) commentInput.placeholder = tr('giftCommentPlaceholder', 'Сообщение или пожелание (необязательно)');

    document.getElementById('xnightPurchaseCommentWrap').style.display =
      opts.allowComment ? 'block' : 'none';
    document.getElementById('xnightPurchaseComment').value = '';

    var err = document.getElementById('xnightPurchaseError');
    err.textContent = enough ? '' : tr('notEnoughBalanceErr', 'Недостаточно nights для этой покупки');
    err.style.display = enough ? 'none' : 'block';

    var actions = document.querySelector('#xnightPurchaseModal .xnight-modal-actions');
    if (actions) {
      actions.style.display = 'flex';
      actions.style.justifyContent = 'flex-end';
      actions.style.alignItems = 'center';
      actions.style.width = '100%';
    }
    var ghost = document.querySelector('#xnightPurchaseModal .xnight-btn-ghost');
    if (ghost) {
      ghost.textContent = tr('cancelBtn', 'Отмена');
      ghost.style.margin = '0';
      ghost.style.minWidth = 'auto';
    }

    var confirm = document.getElementById('xnightPurchaseConfirm');
    confirm.disabled = !enough;
    confirm.style.display = 'inline-block';
    confirm.textContent = enough
      // The trailing coin emoji rendered as a tofu box in the button, and the
      // rest of the modal already spells the currency out as "nights".
      ? (opts.confirmLabel
        ? (opts.confirmLabel + ' · ' + price + ' nights')
        : (isSelf ? (tr('buyForBtn', 'Купить за ') + price + ' nights') : (tr('sendForBtn', 'Отправить за ') + price + ' nights')))
      : tr('notEnoughBtn', 'Недостаточно средств');
    confirm.onclick = runPurchase;

    document.getElementById('xnightPurchaseModal').classList.add('visible');
  }

  async function runPurchase() {
    if (!purchaseState || purchaseState.busy) return;

    function tr(key, def) {
      if (typeof window !== 'undefined' && typeof window.getTranslation === 'function') {
        return window.getTranslation(key, def);
      }
      return def;
    }

    var confirm = document.getElementById('xnightPurchaseConfirm');
    var err = document.getElementById('xnightPurchaseError');
    var comment = (document.getElementById('xnightPurchaseComment').value || '').trim();

    purchaseState.busy = true;
    confirm.disabled = true;
    confirm.textContent = tr('sendingStatus', 'Отправляем…');
    err.style.display = 'none';

    var result;
    try {
      result = await purchaseState.opts.onConfirm(comment);
    } catch (e) {
      result = { ok: false, error: tr('connErr', 'Ошибка соединения') };
    }

    purchaseState.busy = false;

    if (result && result.ok) {
      var card = document.querySelector('#xnightPurchaseModal .xnight-modal-card');
      card.classList.add('purchase-done');
      celebrate(card, 160);

      var art = document.querySelector('#xnightPurchaseModal .xnight-purchase-art');
      if (art) art.classList.add('art-pop');

      document.getElementById('xnightPurchaseTitle').textContent = tr('doneTitle', 'Готово!');
      document.getElementById('xnightPurchaseRows').innerHTML =
        '<div class="xnight-purchase-success">' + Icon.svg('check', 22) + '<span>'
        + (result.message || tr('giftSentMsg', 'Подарок отправлен')) + '</span></div>';
      document.getElementById('xnightPurchaseCommentWrap').style.display = 'none';
      confirm.style.display = 'none';

      var actions = document.querySelector('#xnightPurchaseModal .xnight-modal-actions');
      if (actions) {
        actions.style.display = 'flex';
        actions.style.justifyContent = 'center';
        actions.style.alignItems = 'center';
        actions.style.width = '100%';
        actions.style.marginTop = '16px';
      }

      var ghost = document.querySelector('#xnightPurchaseModal .xnight-btn-ghost');
      if (ghost) {
        ghost.textContent = tr('closeBtn', 'Закрыть');
        ghost.style.margin = '0 auto';
        ghost.style.minWidth = '140px';
        ghost.style.padding = '10px 24px';
        ghost.style.borderRadius = '12px';
        ghost.style.textAlign = 'center';
      }

      setTimeout(closePurchase, 3000);
    } else {
      confirm.disabled = false;
      confirm.textContent = tr('retryBtn', 'Повторить');
      err.textContent = (result && result.error) || tr('purchaseFailedErr', 'Не удалось завершить покупку');
      err.style.display = 'block';
    }
  }

  function closePurchase() {
    var el = document.getElementById('xnightPurchaseModal');
    if (!el) return;
    el.classList.remove('visible');

    var card = el.querySelector('.xnight-modal-card');
    if (card) card.classList.remove('purchase-done');
    var art = el.querySelector('.xnight-purchase-art');
    if (art) art.classList.remove('art-pop');

    var confirm = document.getElementById('xnightPurchaseConfirm');
    if (confirm) confirm.style.display = '';
    var ghost = el.querySelector('.xnight-btn-ghost');
    if (ghost) {
      ghost.textContent = (typeof window.getTranslation === 'function') ? window.getTranslation('cancelBtn', 'Отмена') : 'Отмена';
      ghost.style.margin = '0';
      ghost.style.minWidth = 'auto';
    }

    purchaseState = null;
  }

  window.XNightPurchase = { open: openPurchase, close: closePurchase };

  // =========================================================================
  // Gift transfer
  //
  // Follows transferStarGift.tsx in webk: the collectible on its own backdrop,
  // an arrow, then the recipient's avatar; below that a sentence naming both,
  // and the rolled attributes with their rarities. The confirm button carries
  // the fee, so what is being paid is never in doubt.
  // =========================================================================
  var transferState = null;

  function buildTransferModal() {
    if (document.getElementById('xnightTransferModal')) return;

    var el = document.createElement('div');
    el.id = 'xnightTransferModal';
    el.className = 'xnight-modal-overlay';
    el.innerHTML = ''
      + '<div class="xnight-modal-card xnight-transfer-card" role="dialog" aria-modal="true">'
      + '  <button class="xnight-modal-close" type="button" aria-label="Закрыть"'
      + '          onclick="XNightTransfer.close()">' + Icon.svg('close', 18) + '</button>'
      + '  <div class="xnight-transfer-graph">'
      // The gift keeps its own rounded box so the painted backdrop is clipped
      // to it, exactly as webk's .giftWrap does.
      + '    <div class="xnight-transfer-gift" id="xnightTransferGift">'
      + '      <div class="xnight-transfer-gift-backdrop" id="xnightTransferGiftBackdrop"></div>'
      + '      <div class="xnight-transfer-gift-art" id="xnightTransferGiftArt"></div>'
      + '    </div>'
      + '    <div class="xnight-transfer-arrow">' + Icon.svg('next', 24) + '</div>'
      + '    <div class="xnight-transfer-peer" id="xnightTransferPeer"></div>'
      + '  </div>'
      + '  <div class="xnight-transfer-text" id="xnightTransferText"></div>'
      + '  <div class="xnight-transfer-table" id="xnightTransferTable"></div>'
      + '  <div class="xnight-purchase-error" id="xnightTransferError"></div>'
      + '  <div class="xnight-purchase-actions">'
      + '    <button type="button" class="xnight-btn-ghost" onclick="XNightTransfer.close()">Отмена</button>'
      + '    <button type="button" class="xnight-btn-primary" id="xnightTransferConfirm">Передать</button>'
      + '  </div>'
      + '</div>';
    document.body.appendChild(el);

    el.addEventListener('click', function (e) {
      if (e.target === el) closeTransfer();
    });
  }

  /** An attribute row, reusing the info dialog's tier-tinted styling. */
  function transferAttrRow(label, attr) {
    if (!attr) return '';
    var pct = attr.rarityPercent != null ? attr.rarityPercent + '%' : '';
    return '<div class="xnight-gift-info-row xnight-tier-' + escapeText(attr.tier || 'common') + '">'
      + '<div class="xnight-gift-info-row-label">' + escapeText(label) + '</div>'
      + '<div class="xnight-gift-info-row-value">'
      + '<span>' + escapeText(attr.name || '—') + '</span>'
      + (pct ? '<span class="xnight-gift-info-rarity">' + escapeText(pct) + '</span>' : '')
      + '</div></div>';
  }

  /**
   * Opens the transfer confirmation.
   *
   * @param {object} opts
   *   gift        { title, number, jsonUrl, tgs, img, model, backdrop, pattern }
   *   recipient   { login, name, avatarHtml }
   *   fee         cost of the transfer
   *   balance     the sender's balance
   *   onConfirm   async () => ({ ok, error })
   */
  function openTransfer(opts) {
    buildTransferModal();

    var gift = opts.gift || {};
    var recipient = opts.recipient || {};
    var fee = Number(opts.fee || 0);
    var balance = Number(opts.balance || 0);
    var enough = balance >= fee;

    transferState = { opts: opts, fee: fee, busy: false };

    var backdropEl = document.getElementById('xnightTransferGiftBackdrop');
    if (backdropEl) {
      backdropEl.innerHTML = '';
      if (gift.backdrop && window.XNightGiftArt) {
        // `small` picks the thumbnail pattern layout, which is what fits a 60px
        // box; the card layout would tile far too coarsely.
        backdropEl.innerHTML = window.XNightGiftArt.backdropHtml(gift, true);
        window.XNightGiftArt.hydrateBackdrops(backdropEl);
      }
    }

    var artEl = document.getElementById('xnightTransferGiftArt');
    if (artEl) {
      artEl.innerHTML = '';
      if (window.XNightSticker && (gift.jsonUrl || gift.tgs)) {
        window.XNightSticker.load(artEl, gift.jsonUrl || '', gift.tgs || '', gift.img || '', 48, {
          hoverPlay: false,
        });
      } else if (gift.img) {
        artEl.innerHTML = '<img src="' + escapeText(gift.img) + '" alt="">';
      }
    }

    var peerEl = document.getElementById('xnightTransferPeer');
    if (peerEl) {
      // The avatar markup is built by the caller: it owns the user records and
      // the avatar conventions, which this file has no business knowing.
      peerEl.innerHTML = recipient.avatarHtml || '';
    }

    var name = gift.title || 'Подарок';
    if (gift.number) name += ' #' + gift.number;
    var peerName = recipient.name || ('@' + (recipient.login || ''));

    var textEl = document.getElementById('xnightTransferText');
    if (textEl) {
      textEl.innerHTML = 'Передать <strong>' + escapeText(name) + '</strong> пользователю '
        + '<strong>' + escapeText(peerName) + '</strong>'
        + (fee > 0 ? ' за <strong>' + fee + ' nights</strong>?' : '?');
    }

    var tableEl = document.getElementById('xnightTransferTable');
    if (tableEl) {
      tableEl.innerHTML = ''
        + transferAttrRow('Модель', gift.model)
        + transferAttrRow('Фон', gift.backdrop)
        + transferAttrRow('Узор', gift.pattern);
    }

    var err = document.getElementById('xnightTransferError');
    if (err) {
      err.textContent = enough ? '' : 'Недостаточно nights: нужно ' + fee + ', у вас ' + balance;
      err.style.display = enough ? 'none' : 'block';
    }

    var confirm = document.getElementById('xnightTransferConfirm');
    confirm.disabled = !enough;
    confirm.textContent = enough
      ? (fee > 0 ? 'Передать · ' + fee + ' nights' : 'Передать')
      : 'Недостаточно средств';
    confirm.onclick = runTransfer;

    document.getElementById('xnightTransferModal').classList.add('visible');
  }

  async function runTransfer() {
    var state = transferState;
    if (!state || state.busy) return;

    var confirm = document.getElementById('xnightTransferConfirm');
    var err = document.getElementById('xnightTransferError');

    state.busy = true;
    confirm.disabled = true;
    confirm.textContent = 'Передаём…';
    if (err) err.style.display = 'none';

    var result;
    try {
      result = await state.opts.onConfirm();
    } catch (e) {
      result = { ok: false, error: 'Ошибка соединения' };
    }

    // The dialog may have been closed while the request was in flight; the
    // outcome then belongs to a dialog that no longer exists.
    if (transferState !== state) return;
    state.busy = false;

    if (result && result.ok) {
      closeTransfer();
      return;
    }

    confirm.disabled = false;
    confirm.textContent = 'Повторить';
    if (err) {
      err.textContent = (result && result.error) || 'Не удалось передать подарок';
      err.style.display = 'block';
    }
  }

  function closeTransfer() {
    var el = document.getElementById('xnightTransferModal');
    if (!el) return;
    el.classList.remove('visible');

    // Stop the animation rather than leaving it rendering behind a closed
    // dialog.
    var artEl = document.getElementById('xnightTransferGiftArt');
    if (artEl) artEl.innerHTML = '';
    var backdropEl = document.getElementById('xnightTransferGiftBackdrop');
    if (backdropEl) backdropEl.innerHTML = '';

    transferState = null;
  }

  window.XNightTransfer = { open: openTransfer, close: closeTransfer };


  // =========================================================================
  // Gift upgrade
  //
  // Mirrors the Telegram WebK sequence: a horizontal reel of candidate models
  // spins, decelerates onto the winning one, then the result is revealed.
  // =========================================================================
  var upgradeState = null;

  function buildUpgradeModal() {
    if (document.getElementById('xnightUpgradeModal')) return;

    var el = document.createElement('div');
    el.id = 'xnightUpgradeModal';
    el.className = 'xnight-modal-overlay';
    el.innerHTML = ''
      + '<div class="xnight-modal-card xnight-upgrade-card" role="dialog" aria-modal="true">'
      + '  <button class="xnight-modal-close" type="button" aria-label="Закрыть"'
      + '          onclick="XNightUpgrade.close()">' + Icon.svg('close', 18) + '</button>'
      + '  <div class="xnight-upgrade-stage">'
      + '    <div class="xnight-upgrade-backdrop" id="xnightUpgradeBackdrop">'
      + '      <div class="xnight-backdrop-halo"></div>'
      + '    </div>'
      + '    <div class="xnight-upgrade-preview" id="xnightUpgradePreview"></div>'
      + '    <div class="xnight-upgrade-backdrop-strip" id="xnightUpgradeBgStrip"></div>'
      + '    <div class="xnight-upgrade-models-3d-wrap">'
      + '       <div class="xnight-upgrade-models-3d-track" id="xnightUpgradeModelsTrack"></div>'
      + '    </div>'
      + '    <div class="xnight-upgrade-result" id="xnightUpgradeResult"></div>'
      + '  </div>'
      + '  <div class="xnight-upgrade-title" id="xnightUpgradeTitle">Улучшение подарка</div>'
      + '  <div class="xnight-upgrade-sub" id="xnightUpgradeSub">'
      + '    Подарок станет уникальным: получит модель, фон и узор.'
      + '  </div>'
      + '  <div class="xnight-upgrade-attrs" id="xnightUpgradeAttrs"></div>'
      + '  <div class="xnight-purchase-error" id="xnightUpgradeError"></div>'
      + '  <div class="xnight-purchase-actions">'
      + '    <button type="button" class="xnight-btn-ghost" onclick="XNightUpgrade.close()">Отмена</button>'
      + '    <button type="button" class="xnight-btn-primary" id="xnightUpgradeConfirm">Улучшить</button>'
      + '  </div>'
      + '</div>';
    document.body.appendChild(el);

    el.addEventListener('click', function (e) {
      if (e.target === el) closeUpgrade();
    });
  }

  var REEL_SLOT_WIDTH = 132;

  /**
   * @param {object} opts
   *   gift      the gift record being upgraded
   *   item      its catalogue entry (for artwork)
   *   price     upgrade cost
   *   balance   the owner's balance
   *   models    attribute table: rolled models, with their animations
   *   backdrops attribute table: rolled backdrops
   *   patterns  attribute table: rolled patterns
   *   candidates array of preview image urls to spin through
   *   onConfirm async () => ({ ok, error, upgrade })
   *
   * Before confirming, the dialog shows a preview: one random model on one
   * random backdrop at a time, cycling to another when the model's animation
   * ends. This is what webk's createStarGiftUpgradePopup does — the point is to
   * demonstrate what the gift *could* become, so nothing here is the real roll.
   *
   * The reel is only used afterwards, to land on what the server actually drew.
   * It spins through PNG stills rather than animations: a model animation is
   * ~200 KB of JSON and the reel holds dozens of frames visible for a few
   * milliseconds each. The winner is then revealed as the real Lottie animation.
   */
  function openUpgrade(opts) {
    buildUpgradeModal();

    upgradeState = { opts: opts, busy: false, spinning: false };

    
    var result = document.getElementById('xnightUpgradeResult');
    result.innerHTML = '';
    result.classList.remove('revealed');

    // Build the reel: repeated candidates so the spin never runs out of frames.
    var candidates = (opts.candidates && opts.candidates.length)
      ? opts.candidates
      : [opts.item && opts.item.img].filter(Boolean);

    // Backdrop: one layer behind everything whose colour is swapped during the
    // roll. Telegram does not scroll backdrops, it flips between them, so this
    // cross-fades rather than translating a strip of slots.
    var backdrop = document.getElementById('xnightUpgradeBackdrop');

    var shuffle = function (list) {
      return (list && list.length) ? list.slice().sort(function () { return 0.5 - Math.random(); }) : [];
    };
    upgradeState.models = shuffle(opts.models);
    upgradeState.backdrops = shuffle(opts.backdrops);
    upgradeState.patterns = shuffle(opts.patterns);

    backdrop.classList.remove('settled');
    // Drop any pattern left from a previous roll before priming the new one.
    var stale = backdrop.querySelectorAll('.xnight-backdrop-pattern');
    for (var s = 0; s < stale.length; s += 1) stale[s].remove();
    backdrop.__xnightPatternKey = null;



    document.getElementById('xnightUpgradeTitle').textContent = 'Улучшение подарка';
    document.getElementById('xnightUpgradeSub').textContent =
      'Подарок станет уникальным: получит модель, фон и узор.';

    var attrs = document.getElementById('xnightUpgradeAttrs');
    attrs.innerHTML = ''
      + row('Стоимость', (opts.price || 0) + ' nights', true)
      + row('Ваш баланс', (opts.balance || 0) + ' nights');

    var err = document.getElementById('xnightUpgradeError');
    err.style.display = 'none';
    err.textContent = '';

    var confirm = document.getElementById('xnightUpgradeConfirm');
    var enough = Number(opts.balance || 0) >= Number(opts.price || 0);
    confirm.disabled = !enough;
    confirm.style.display = '';
    confirm.textContent = enough ? 'Улучшить за ' + (opts.price || 0) : 'Недостаточно средств';
    confirm.onclick = runUpgrade;

    document.getElementById('xnightUpgradeModal').classList.add('visible');

    startPreviewCycle();
  }

  // =========================================================================
  // Preview cycle
  //
  // Ported from createStarGiftUpgradePopup in telegram-webk: rather than a
  // reel, the dialog plays one random model over one random backdrop, and moves
  // on to another set when the animation finishes. Advancing on the animation's
  // own end (instead of a fixed interval) is what keeps the model from being cut
  // off mid-motion.
  // =========================================================================

  /** How long to hold a model whose animation never reports finishing. */
  var PREVIEW_FALLBACK_MS = 2000;

  /** Picks a random entry, avoiding `current` when the table has alternatives. */
  function randomExcept(list, current) {
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];

    var pick = list[Math.floor(Math.random() * list.length)];
    if (pick === current) {
      pick = list[(list.indexOf(pick) + 1) % list.length];
    }
    return pick;
  }

  function startPreviewCycle() {
    var stage = document.querySelector('#xnightUpgradeModal .xnight-upgrade-stage');
    if (stage) stage.classList.add('previewing-stage');

    upgradeState.previewToken = (upgradeState.previewToken || 0) + 1;
    upgradeState.preview = {};

    advancePreview();
  }

  function stopPreviewCycle() {
    if (upgradeState) {
      // Invalidating the token makes any in-flight animation load and any
      // pending timer drop out rather than mounting over the reel.
      upgradeState.previewToken = (upgradeState.previewToken || 0) + 1;
      clearTimeout(upgradeState.previewTimer);
      upgradeState.previewTimer = null;
    }

    var stage = document.querySelector('#xnightUpgradeModal .xnight-upgrade-stage');
    if (stage) stage.classList.remove('previewing-stage');

    var host = document.getElementById('xnightUpgradePreview');
    if (host) host.innerHTML = '';
  }

  /** Shows one random model/backdrop/pattern, then queues the next set. */
  function advancePreview() {
    if (!upgradeState) return;

    var host = document.getElementById('xnightUpgradePreview');
    var backdrop = document.getElementById('xnightUpgradeBackdrop');
    if (!host || !backdrop) return;

    var state = upgradeState.preview;
    var token = upgradeState.previewToken;

    state.model = randomExcept(upgradeState.models, state.model);
    state.backdrop = randomExcept(upgradeState.backdrops, state.backdrop);
    state.pattern = randomExcept(upgradeState.patterns, state.pattern);

    applyBackdrop(backdrop, state.backdrop, state.pattern);

    var next = function () {
      // A newer cycle (or the roll itself) has taken over.
      if (!upgradeState || upgradeState.previewToken !== token) return;
      advancePreview();
    };

    var model = state.model;
    var json = (model && model.jsonUrl) || '';
    var tgs = (model && model.tgs) || '';
    var img = (model && model.img) || (upgradeState.opts.item || {}).img || '';

    if (window.XNightSticker && (json || tgs)) {
      // loop:false + onComplete is the cycle's clock: the next model appears
      // when this one has played through, exactly as webk does it.
      window.XNightSticker.load(host, json, tgs, img, 132, {
        hoverPlay: false,
        loop: false,
        onComplete: next,
      });

      // Safety net for an animation that never reports completing, so the cycle
      // cannot stall on one model.
      clearTimeout(upgradeState.previewTimer);
      upgradeState.previewTimer = setTimeout(next, PREVIEW_FALLBACK_MS * 3);
      return;
    }

    // No animation to time against: fall back to a fixed hold on the still.
    host.innerHTML = img
      ? '<img src="' + escapeText(img) + '" alt="">'
      : '';

    clearTimeout(upgradeState.previewTimer);
    upgradeState.previewTimer = setTimeout(next, PREVIEW_FALLBACK_MS);
  }


  /**
   * Applies a backdrop to the stage.
   *
   * The colours are written to registered custom properties rather than to
   * `background` directly: that is what allows the browser to interpolate
   * between two backdrops instead of cutting from one to the next.
   *
   * @param {HTMLElement} el   the backdrop layer
   * @param {object} bg        the backdrop attribute
   * @param {object} pattern   the pattern attribute, tiled over the gradient
   */
  function applyBackdrop(el, bg, pattern) {
    if (!el || !bg) return;

    var center = bg.centerColor || bg.center || '#1d4ed8';
    var edge = bg.edgeColor || bg.edge || '#0b1e4d';

    el.style.setProperty('--xnight-backdrop-center-color', center);
    el.style.setProperty('--xnight-backdrop-edge-color', edge);

    if (pattern) swapPattern(el, bg, pattern);
  }

  /**
   * Cross-fades a new tiled pattern into the backdrop.
   *
   * A fresh canvas is painted off to the side, faded in, and the previous one is
   * faded out and removed — the same enter/leave transition webk uses, which
   * avoids the flicker of repainting a single canvas in place.
   */
  function swapPattern(el, bg, pattern) {
    var art = window.XNightGiftArt;
    // Feature-detected, not just presence-checked: a cached older xnight-gifts.js
    // still defines XNightGiftArt but without paintPattern, and losing the pattern
    // is far better than throwing out of the middle of the roll.
    if (!art || typeof art.paintPattern !== 'function') return;

    // Skip when the pattern has not actually changed: a repaint would restart
    // the transition for no visible reason.
    var key = (pattern && (pattern.id || pattern.name)) || '';
    if (el.__xnightPatternKey === key) return;
    el.__xnightPatternKey = key;

    var previous = el.querySelector('.xnight-backdrop-pattern:not(.is-leaving)');

    var canvas = document.createElement('canvas');
    canvas.className = 'xnight-backdrop-pattern is-entering';
    el.appendChild(canvas);

    // The canvas spans the stage, so it is sized from the layer it lives in.
    var rect = el.getBoundingClientRect();
    canvas.style.width = Math.round(rect.width || 0) + 'px';
    canvas.style.height = Math.round(rect.height || 0) + 'px';

    // Only the pattern is drawn here; the gradient is the CSS halo underneath.
    art.paintPattern(canvas, bg, pattern);

    // Force a frame so the transition runs from the entering state.
    void canvas.offsetWidth;
    canvas.classList.remove('is-entering');

    if (previous) {
      previous.classList.add('is-leaving');
      setTimeout(function () {
        if (previous.parentNode) previous.parentNode.removeChild(previous);
      }, 260);
    }
  }

  /**
   * Rolls the backdrop by flipping through candidates and easing out onto the
   * winner. Resolves once the winning colour is on screen.
   */
  /** Spins the model reel and settles on `winnerSrc`. Resolves when it stops. */

  async function runUpgrade() {
    if (!upgradeState || upgradeState.busy) return;

    var confirm = document.getElementById('xnightUpgradeConfirm');
    var err = document.getElementById('xnightUpgradeError');

    // Captured up front: closeUpgrade() drops upgradeState, and the dialog can
    // be closed while the request is in flight as well as by the success path
    // below. Reading opts off the state afterwards throws, and the throw lands
    // in a promise nobody awaits — which is exactly how the reveal went missing.
    var state = upgradeState;
    var opts = state.opts;

    state.busy = true;
    confirm.disabled = true;
    confirm.textContent = 'Улучшаем…';
    err.style.display = 'none';

    var result;
    try {
      result = await opts.onConfirm();
    } catch (e) {
      result = { ok: false, error: 'Ошибка соединения' };
    }

    // Closed or reopened while the request was in flight: the roll belongs to a
    // dialog that is no longer on screen.
    if (upgradeState !== state) return;

    if (!result || !result.ok) {
      state.busy = false;
      confirm.disabled = false;
      confirm.textContent = 'Повторить';
      err.textContent = (result && result.error) || 'Не удалось улучшить подарок';
      err.style.display = 'block';
      return;
    }

    // Success! The dialog closes and hands the roll back through onDone, so the
    // caller can open the details modal and run the reel there.
    closeUpgrade();

    if (typeof opts.onDone === 'function') opts.onDone(result.upgrade || {});
  }

  function closeUpgrade() {
    var el = document.getElementById('xnightUpgradeModal');
    if (!el) return;

    // Before dropping the state, so the cycle's timer and pending loads stop
    // rather than firing into a closed dialog.
    stopPreviewCycle();

    el.classList.remove('visible');

    var stage = el.querySelector('.xnight-upgrade-stage');
    if (stage) stage.classList.remove('spinning-stage', 'revealed-stage', 'previewing-stage');

    var ghost = el.querySelector('.xnight-btn-ghost');
    if (ghost) ghost.textContent = 'Отмена';

    upgradeState = null;
  }

  window.XNightUpgrade = { open: openUpgrade, close: closeUpgrade };

  // =========================================================================
  // Shared helpers
  // =========================================================================
  function escapeText(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // Single quotes matter because much of the markup here is built with
      // single-quoted attribute values.
      .replace(/'/g, '&#39;');
  }

  window.XNightUI = {
    icon: Icon,
    escapeText: escapeText,
    hydrateIcons: Icon.hydrate,
  };

  // Replace icon placeholders in the static markup as soon as it exists.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { Icon.hydrate(); });
  } else {
    Icon.hydrate();
  }
}());
