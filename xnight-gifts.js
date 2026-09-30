/**
 * Saved Messages ("Избранное") and collectible gift rendering.
 *
 * Adds the client half of the gift features:
 *   - a self-chat pinned to the top of the conversation list;
 *   - service messages for received and upgraded gifts, drawn as gift cards
 *     rather than plain bubbles;
 *   - the collectible backdrop (radial gradient + tiled pattern) painted on a
 *     canvas, following stargiftBackdrop.tsx from telegram-webk;
 *   - the upgrade flow wired to /api/gifts/upgrade;
 *   - a skeleton placeholder while a .tgs sticker is still loading.
 *
 * Loaded after xnight-ui.js and before the application scripts.
 */
(function () {
  'use strict';

  // =========================================================================
  // Backdrop painting
  //
  // Telegram tiles the pattern emoji at fixed offsets over a radial gradient.
  // The positions below are taken from stargiftBackdrop.tsx: [x, y, size,
  // opacity], laid out for a 266x184 card and a 120x120 thumbnail.
  // =========================================================================
  var MIN_OPACITY = 0.12;
  var MID_OPACITY = 0.2;
  var MAX_OPACITY = 0.28;

  // Counter behind the per-card art ids in giftMessageHtml.
  var artSeq = 0;

  // Fallback box size when an element has not been laid out yet.
  var CARD_W = 266;
  var CARD_H = 184;
  var SMALL = 120;

  /**
   * Ring layout for the tiled pattern.
   *
   * count  symbols evenly spaced around the ring
   * rx/ry  ring radius as a fraction of the box's width/height, so the pattern
   *        fills a wide banner and a tall card alike
   * size   symbol size as a fraction of the box's *shorter* side — one uniform
   *        number, which is what keeps the symbols from being stretched
   * phase  starting angle, so neighbouring rings interleave instead of lining up
   */
  var RINGS = [
    { count: 4,  rx: 0.20, ry: 0.22, size: 0.100, phase: -0.30, alpha: MAX_OPACITY },
    { count: 6,  rx: 0.35, ry: 0.37, size: 0.082, phase: 0.18,  alpha: MID_OPACITY },
    { count: 8,  rx: 0.50, ry: 0.52, size: 0.066, phase: 0.44,  alpha: MIN_OPACITY },
  ];

  // A thumbnail gets a single ring of slightly larger symbols.
  var RINGS_SMALL = [
    { count: 8, rx: 0.38, ry: 0.39, size: 0.130, phase: -0.20, alpha: MAX_OPACITY },
  ];

  /**
   * Pattern placements for a box, as {x, y, size, alpha} with x/y at the centre
   * of each symbol.
   *
   * @param {number} w    box width in CSS pixels
   * @param {number} h    box height in CSS pixels
   * @param {boolean} small use the sparser thumbnail layout
   */
  function patternPlacements(w, h, small) {
    var rings = small ? RINGS_SMALL : RINGS;
    // The uniform basis for symbol size: the shorter side, so a symbol never
    // grows past the narrow dimension of a tall or wide box.
    var basis = Math.min(w, h);
    var cx = w / 2;
    var cy = h / 2;
    var out = [];

    for (var r = 0; r < rings.length; r += 1) {
      var ring = rings[r];
      var size = basis * ring.size;

      for (var i = 0; i < ring.count; i += 1) {
        var angle = ring.phase + (i * 2 * Math.PI) / ring.count;
        out.push({
          x: cx + Math.cos(angle) * ring.rx * w,
          y: cy + Math.sin(angle) * ring.ry * h,
          size: size,
          alpha: ring.alpha,
        });
      }
    }

    return out;
  }

  /**
   * Draws one pattern symbol centred at (0,0) in a `size`-wide box.
   * Vector shapes rather than emoji so they stay crisp and take the tint.
   */
  function drawSymbol(ctx, symbol, size) {
    var r = size / 2;
    ctx.beginPath();

    switch (symbol) {
      case 'star': {
        for (var i = 0; i < 5; i += 1) {
          var outer = (i * 4 * Math.PI) / 5 - Math.PI / 2;
          var inner = outer + (2 * Math.PI) / 5;
          if (i === 0) ctx.moveTo(Math.cos(outer) * r, Math.sin(outer) * r);
          else ctx.lineTo(Math.cos(outer) * r, Math.sin(outer) * r);
          ctx.lineTo(Math.cos(inner) * r * 0.45, Math.sin(inner) * r * 0.45);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'diamond': {
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.72, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.72, 0);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'heart': {
        var h = r * 0.9;
        ctx.moveTo(0, h * 0.75);
        ctx.bezierCurveTo(-h * 1.6, -h * 0.2, -h * 0.6, -h * 1.3, 0, -h * 0.45);
        ctx.bezierCurveTo(h * 0.6, -h * 1.3, h * 1.6, -h * 0.2, 0, h * 0.75);
        ctx.fill();
        break;
      }
      case 'ring': {
        ctx.lineWidth = Math.max(1.5, size * 0.16);
        ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'spark': {
        ctx.lineWidth = Math.max(1.5, size * 0.14);
        for (var a = 0; a < 4; a += 1) {
          var ang = (a * Math.PI) / 4;
          ctx.moveTo(Math.cos(ang) * r, Math.sin(ang) * r);
          ctx.lineTo(-Math.cos(ang) * r, -Math.sin(ang) * r);
        }
        ctx.stroke();
        break;
      }
      case 'wave': {
        ctx.lineWidth = Math.max(1.5, size * 0.13);
        ctx.moveTo(-r, 0);
        ctx.bezierCurveTo(-r * 0.5, -r * 0.8, r * 0.5, r * 0.8, r, 0);
        ctx.stroke();
        break;
      }
      case 'hex': {
        for (var k = 0; k < 6; k += 1) {
          var ha = (k * Math.PI) / 3 - Math.PI / 6;
          var hx = Math.cos(ha) * r;
          var hy = Math.sin(ha) * r;
          if (k === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'bolt': {
        ctx.moveTo(r * 0.25, -r);
        ctx.lineTo(-r * 0.45, r * 0.12);
        ctx.lineTo(r * 0.02, r * 0.12);
        ctx.lineTo(-r * 0.25, r);
        ctx.lineTo(r * 0.5, -r * 0.15);
        ctx.lineTo(r * 0.02, -r * 0.15);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'clover': {
        for (var c = 0; c < 4; c += 1) {
          var ca = (c * Math.PI) / 2;
          ctx.beginPath();
          ctx.arc(Math.cos(ca) * r * 0.42, Math.sin(ca) * r * 0.42, r * 0.42, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'crystal': {
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.62, -r * 0.25);
        ctx.lineTo(r * 0.38, r);
        ctx.lineTo(-r * 0.38, r);
        ctx.lineTo(-r * 0.62, -r * 0.25);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'crown': {
        ctx.moveTo(-r, r * 0.55);
        ctx.lineTo(-r, -r * 0.35);
        ctx.lineTo(-r * 0.45, r * 0.1);
        ctx.lineTo(0, -r * 0.7);
        ctx.lineTo(r * 0.45, r * 0.1);
        ctx.lineTo(r, -r * 0.35);
        ctx.lineTo(r, r * 0.55);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'phoenix': {
        ctx.moveTo(0, -r);
        ctx.bezierCurveTo(r, -r * 0.5, r * 0.5, r * 0.5, 0, r);
        ctx.bezierCurveTo(-r * 0.5, r * 0.5, -r, -r * 0.5, 0, -r);
        ctx.fill();
        break;
      }
      default: {
        ctx.arc(0, 0, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Paints a collectible backdrop into a canvas.
   *
   * Patterns come in two forms: attributes from api.changes.tg carry a
   * `symbolUrl` pointing at the real Telegram sticker, which is tiled as an
   * image; the built-in fallback attributes carry a `symbol` name drawn as a
   * vector shape. The image form loads asynchronously, so the gradient is
   * painted immediately and the tiles are drawn once the sprite arrives.
   *
   * @param {object} backdrop {centerColor, edgeColor, patternColor}
   * @param {object} pattern  {symbol} or {symbolUrl}
   * @param {boolean} small   use the 120x120 layout
   */
  function paintBackdrop(canvas, backdrop, pattern, small) {
    if (!canvas || !backdrop) return;

    // The canvas is stretched to its container, so its backing store must match
    // the container's real aspect ratio or everything drawn into it is skewed.
    // A detached element has no layout, so the declared size is the fallback.
    var w = 0;
    var h = 0;
    if (typeof canvas.getBoundingClientRect === 'function') {
      var rect = canvas.getBoundingClientRect();
      w = Math.round(rect.width || 0);
      h = Math.round(rect.height || 0);
    }
    if (!w || !h) {
      w = small ? SMALL : CARD_W;
      h = small ? SMALL : CARD_H;
    }

    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = '100%';
    canvas.style.height = '100%';

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Radial gradient: bright at the centre, darker toward the edges. The radius
    // follows the diagonal so the falloff reaches the corners of any shape.
    var radius = Math.sqrt(w * w + h * h) * 0.62;
    var grad = ctx.createRadialGradient(w / 2, h * 0.44, 0, w / 2, h * 0.44, radius);
    grad.addColorStop(0, backdrop.centerColor || '#1d4ed8');
    grad.addColorStop(1, backdrop.edgeColor || '#0b1e4d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    var placements = patternPlacements(w, h, small);
    var tint = backdrop.patternColor || '#ffffff';

    if (pattern && pattern.symbolUrl) {
      tileSprite(ctx, pattern.symbolUrl, placements, tint, canvas);
      return;
    }

    // Vector fallback for the built-in tables.
    var symbol = (pattern && pattern.symbol) || 'star';
    ctx.fillStyle = tint;
    ctx.strokeStyle = tint;

    for (var i = 0; i < placements.length; i += 1) {
      var p = placements[i];
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      drawSymbol(ctx, symbol, p.size);
      ctx.restore();
    }
  }

  /**
   * Paints only the tiled pattern, leaving the canvas otherwise transparent.
   *
   * Used by the upgrade stage, where the gradient is a CSS layer underneath so
   * its colours can be interpolated between rolls — something a canvas repaint
   * cannot do.
   *
   * @param {HTMLCanvasElement} canvas
   * @param {object} backdrop supplies the tint via patternColor
   * @param {object} pattern  {symbol} or {symbolUrl}
   * @param {boolean} small   use the sparser thumbnail layout
   */
  function paintPattern(canvas, backdrop, pattern, small) {
    if (!canvas || !pattern) return;

    var w = 0;
    var h = 0;
    if (typeof canvas.getBoundingClientRect === 'function') {
      var rect = canvas.getBoundingClientRect();
      w = Math.round(rect.width || 0);
      h = Math.round(rect.height || 0);
    }
    if (!w || !h) {
      w = small ? SMALL : CARD_W;
      h = small ? SMALL : CARD_H;
    }

    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var placements = patternPlacements(w, h, small);
    var tint = (backdrop && backdrop.patternColor) || '#ffffff';

    if (pattern.symbolUrl) {
      tileSprite(ctx, pattern.symbolUrl, placements, tint, canvas);
      return;
    }

    var symbol = pattern.symbol || 'star';
    ctx.fillStyle = tint;
    ctx.strokeStyle = tint;

    for (var i = 0; i < placements.length; i += 1) {
      var p = placements[i];
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      drawSymbol(ctx, symbol, p.size);
      ctx.restore();
    }
  }

  // Sprites are shared across every card that uses the same pattern.
  var spriteCache = new Map(); // url -> Promise<HTMLImageElement|null>

  function loadSprite(url) {
    var cached = spriteCache.get(url);
    if (cached) return cached;

    var promise = new Promise(function (resolve) {
      var img = new Image();
      // The sticker is served from another origin; without this the canvas
      // would be tainted and unreadable.
      img.crossOrigin = 'anonymous';
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = url;
    });

    spriteCache.set(url, promise);
    return promise;
  }

  /**
   * Tiles a sticker across the backdrop, tinted to the backdrop's pattern
   * colour.
   *
   * The sticker is a flat white shape, so it is recoloured by drawing the tint
   * through `source-in` on an offscreen canvas once, then stamping that result
   * at every position.
   */
  function tileSprite(ctx, url, placements, tint, canvas) {
    // A canvas can be repainted (a new roll, a resize) while a sprite is still
    // loading. The generation counter makes a late arrival drop its draw instead
    // of stamping the previous pattern over the current one. Kept on the element
    // itself, since a detached canvas has no dataset.
    var generation = (Number(canvas && canvas.__xnightBackdropGen) || 0) + 1;
    if (canvas) canvas.__xnightBackdropGen = generation;

    loadSprite(url).then(function (img) {
      if (!img) return;
      if (canvas && canvas.__xnightBackdropGen !== generation) return;

      var tinted = tintSprite(img, tint);
      for (var i = 0; i < placements.length; i += 1) {
        var p = placements[i];
        ctx.save();
        ctx.globalAlpha = p.alpha;
        // Drawn as a square centred on the placement, so the sticker keeps its
        // own proportions no matter the shape of the box.
        ctx.drawImage(tinted, p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        ctx.restore();
      }
    });
  }

  function tintSprite(img, tint) {
    var size = 128;
    var off = document.createElement('canvas');
    off.width = size;
    off.height = size;

    var octx = off.getContext('2d');
    if (!octx) return img;

    octx.drawImage(img, 0, 0, size, size);
    octx.globalCompositeOperation = 'source-in';
    octx.fillStyle = tint;
    octx.fillRect(0, 0, size, size);

    return off;
  }

  /** Markup for a backdrop canvas; call `hydrateBackdrops` afterwards. */
  function backdropHtml(upgrade, small) {
    if (!upgrade || !upgrade.backdrop) return '';
    var payload = encodeURIComponent(JSON.stringify({
      backdrop: upgrade.backdrop,
      pattern: upgrade.pattern,
      small: Boolean(small),
    }));
    return '<canvas class="xnight-gift-backdrop" data-backdrop="' + payload + '"></canvas>';
  }

  /**
   * Paints every backdrop canvas that has not been painted yet.
   *
   * The config is kept on the element (rather than consumed) so the canvas can
   * be repainted when its box changes size — the layout depends on the real
   * width and height, so a stale painting would be the wrong shape.
   */
  function hydrateBackdrops(root) {
    var scope = root || document;
    var nodes = scope.querySelectorAll('canvas.xnight-gift-backdrop[data-backdrop]');

    for (var i = 0; i < nodes.length; i += 1) {
      var canvas = nodes[i];
      if (canvas.__xnightBackdropPainted) continue;

      var raw = canvas.getAttribute('data-backdrop');
      try {
        var cfg = JSON.parse(decodeURIComponent(raw));
        canvas.__xnightBackdropCfg = cfg;
        canvas.__xnightBackdropPainted = true;

        // A canvas whose container has not been laid out yet measures 0x0, which
        // would paint the wrong shape. Defer to the next frame in that case so
        // the real size is available.
        var measurable = typeof canvas.getBoundingClientRect === 'function';
        var width = measurable ? (canvas.getBoundingClientRect().width || 0) : 0;

        if (measurable && width < 1) deferPaint(canvas, cfg);
        else paintBackdrop(canvas, cfg.backdrop, cfg.pattern, cfg.small);
      } catch (e) { /* leave the canvas blank */ }
    }
  }

  function deferPaint(canvas, cfg) {
    var run = function () {
      paintBackdrop(canvas, cfg.backdrop, cfg.pattern, cfg.small);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  /** Repaints a canvas from the config hydrate stored on it. */
  function repaintBackdrop(canvas) {
    var cfg = canvas && canvas.__xnightBackdropCfg;
    if (!cfg) return;
    paintBackdrop(canvas, cfg.backdrop, cfg.pattern, cfg.small);
  }

  window.XNightGiftArt = {
    paintBackdrop: paintBackdrop,
    paintPattern: paintPattern,
    repaintBackdrop: repaintBackdrop,
    backdropHtml: backdropHtml,
    hydrateBackdrops: hydrateBackdrops,
    patternPlacements: patternPlacements,
    drawSymbol: drawSymbol,
    spriteCache: spriteCache,
  };

  // =========================================================================
  // Sticker loading with a skeleton
  //
  // Models and patterns from api.changes.tg are Lottie animations, served both
  // as plain JSON and as gzipped .tgs. The JSON form is preferred because the
  // endpoint already responds with brotli, so it arrives smaller than the .tgs
  // and needs no inflating; .tgs remains a fallback.
  //
  // Animations are large (a model is ~200 KB of JSON), so a shimmer stands in
  // until one is ready and every result is cached by URL.
  // =========================================================================
  var stickerCache = new Map(); // url -> animation JSON
  var stickerPending = new Map(); // url -> Promise<animation JSON|null>

  function stickerPlaceholderHtml(size) {
    var px = (size || 96) + 'px';
    return '<div class="xnight-sticker-skeleton" style="width:' + px + ';height:' + px + ';"></div>';
  }

  /**
   * Fetches and caches an animation without mounting it.
   *
   * Used to warm the cache while another animation is still playing — the
   * upgrade reel starts this for the winning model so the reveal is instant.
   *
   * @returns {Promise<object|null>} the animation, or null if it failed
   */
  function prefetchAnimation(jsonUrl, tgsUrl) {
    var url = jsonUrl || tgsUrl;
    if (!url) return Promise.resolve(null);

    var cached = stickerCache.get(url);
    if (cached) return Promise.resolve(cached);

    var pending = stickerPending.get(url);
    if (pending) return pending;

    var request = (async function () {
      try {
        var res = await fetch(url);
        if (!res.ok) throw new Error('http ' + res.status);

        var data;
        if (/\.tgs($|\?)/.test(url)) {
          // .tgs is gzipped JSON; lottie-player cannot read it directly.
          var buf = await res.arrayBuffer();
          data = JSON.parse(await inflateGzip(buf));
        } else {
          data = await res.json();
        }

        stickerCache.set(url, data);
        return data;
      } catch (e) {
        return null;
      } finally {
        stickerPending.delete(url);
      }
    }());

    stickerPending.set(url, request);
    return request;
  }

  /**
   * Loads an animation into a `lottie-player`, showing a skeleton until ready.
   *
   * @param {HTMLElement} container element holding the skeleton
   * @param {string} jsonUrl        preferred source (plain JSON)
   * @param {string} tgsUrl         fallback source (gzipped JSON)
   * @param {string} imgUrl         static fallback if neither loads
   */
  async function loadAnimation(container, jsonUrl, tgsUrl, imgUrl, size, opts) {
    if (!container) return null;

    var px = size || 96;
    // Stickers hold on their first frame and only animate under the pointer,
    // so a long list of gifts is not running dozens of Lottie loops at once.
    // Pass { hoverPlay: false } for the few places that must always animate,
    // { loop: false, onComplete } to drive something off the end of one pass.
    var hoverPlay = !(opts && opts.hoverPlay === false);

    function showStill() {
      if (imgUrl) {
        container.innerHTML = '<img src="' + imgUrl + '" alt="" style="width:' + px
          + 'px;height:' + px + 'px;object-fit:contain;">';
      } else {
        container.innerHTML = '';
      }
    }

    var url = jsonUrl || tgsUrl;
    if (!url) {
      showStill();
      return null;
    }

    // A cached animation mounts immediately, with no skeleton flash.
    var cached = stickerCache.get(url);
    if (cached) {
      return await mountPlayer(container, cached, px, hoverPlay, opts);
    }

    container.innerHTML = stickerPlaceholderHtml(px);

    var data = await prefetchAnimation(jsonUrl, tgsUrl);

    // Try the other format before giving up: a missing .json may still have a
    // working .tgs, and vice versa.
    if (!data && jsonUrl && tgsUrl) {
      data = await prefetchAnimation(tgsUrl, null);
    }

    if (data) {
      var player = await mountPlayer(container, data, px, hoverPlay, opts);
      // The player can still refuse the data; fall back rather than leaving an
      // empty box behind.
      if (!player) {
        showStill();
        return null;
      }

      // The library renders its own warning glyph when it rejects an animation,
      // and it does so asynchronously — after load() has already returned. So the
      // error is also watched for, and the still replaces the glyph.
      if (typeof player.addEventListener === 'function') {
        player.addEventListener('error', function () { showStill(); });
      }

      // Returned so a caller can drive playback itself — the upgrade reel
      // freezes every model except the winner.
      return player;
    }

    // Fall back to the static artwork rather than leaving a skeleton forever.
    showStill();
    return null;
  }

  /**
   * Mounts an animation into a fresh `lottie-player`.
   *
   * `lottie-player` is a Lit element whose render container only exists after
   * its first update. Calling `load()` before that leaves it in its Error state,
   * which renders as a warning glyph. So the element is appended first, then the
   * custom element definition and its first render are awaited, and only then is
   * the data handed over.
   *
   * @param {object} [opts] loop (default true when autoplaying) and onComplete,
   *   which fires at the end of a pass — the upgrade preview uses it to cycle to
   *   the next random attribute rather than guessing a duration. Pass
   *   { autoplay: false } to mount a player held on its first frame, which the
   *   upgrade reel needs: 20 running Lottie loops cost far more than the reveal
   *   is worth, and only the winner ever plays.
   * @returns {Promise<HTMLElement|null>} the player, or null if it failed
   */
  function mountPlayer(container, data, px, hoverPlay, opts) {
    var loop = !(opts && opts.loop === false);
    var onComplete = opts && opts.onComplete;
    var autoplay = !(opts && opts.autoplay === false);

    var player = document.createElement('lottie-player');
    player.setAttribute('background', 'transparent');
    player.setAttribute('speed', '1');
    player.style.width = px + 'px';
    player.style.height = px + 'px';

    // Without hover playback the animation plays by itself, unless the caller
    // wants to drive it.
    if (!hoverPlay && autoplay) {
      if (loop) player.setAttribute('loop', '');
      player.setAttribute('autoplay', '');
    } else if (!hoverPlay && loop) {
      // Still loops once the caller starts it.
      player.setAttribute('loop', '');
    }

    container.innerHTML = '';
    container.appendChild(player);

    return whenPlayerReady(player).then(function (isReady) {
      // The element never became a real player: loading into it would render the
      // library's own warning glyph, so the caller's fallback is used instead.
      if (!isReady) {
        container.innerHTML = '';
        return null;
      }

      try {
        player.load(data);
      } catch (e) {
        // Leave the container empty rather than showing the player's own error
        // glyph; the caller decides on a fallback.
        container.innerHTML = '';
        return null;
      }

      if (hoverPlay) attachHoverPlayback(container, player);
      else if (typeof onComplete === 'function') notifyOnComplete(player, onComplete);

      return player;
    });
  }

  /**
   * Calls `onComplete` once the player finishes a pass.
   *
   * `lottie-player` emits `complete` only when it is not looping, so a looping
   * player is watched frame by frame instead. Fires at most once.
   */
  function notifyOnComplete(player, onComplete) {
    var fired = false;
    var done = function () {
      if (fired) return;
      fired = true;
      onComplete();
    };

    player.addEventListener('complete', done);

    // Fallback for builds that do not emit `complete`: watch for the last frame.
    player.addEventListener('frame', function (event) {
      var detail = event && event.detail;
      if (!detail) return;

      var lottie = null;
      try {
        lottie = typeof player.getLottie === 'function' ? player.getLottie() : null;
      } catch (e) { /* not ready */ }
      if (!lottie || !lottie.totalFrames) return;

      if (detail.frame >= lottie.totalFrames - 1) done();
    });
  }

  /**
   * Freezes a player on its first frame and plays it while hovered.
   *
   * The player is stopped as soon as it reports `ready`, which leaves frame 0
   * painted. Pointer enter plays it in a loop; pointer leave stops it, which
   * rewinds back to frame 0.
   */
  function attachHoverPlayback(container, player) {
    var settled = false;

    /**
     * Stops the player so frame 0 stays painted.
     *
     * `stop()` is a no-op until the animation instance exists, so this reports
     * whether it actually took effect and is retried until it does — otherwise
     * a player that emitted no event would keep looping forever.
     */
    function freeze() {
      if (settled) return true;

      var lottie = null;
      try {
        lottie = typeof player.getLottie === 'function' ? player.getLottie() : null;
      } catch (e) { /* not ready yet */ }
      if (!lottie) return false;

      try {
        player.loop = true;
        player.stop();
        settled = true;
      } catch (e) { /* the player will simply keep playing */ }
      return settled;
    }

    // 'ready' fires once the animation is parsed; 'load' is the older name.
    player.addEventListener('ready', freeze);
    player.addEventListener('load', freeze);

    // Some builds emit neither event, so poll briefly as a fallback. Bounded so
    // a player that never loads does not leave a timer running.
    var attempts = 0;
    (function retry() {
      if (freeze() || attempts > 40) return;
      attempts += 1;
      setTimeout(retry, 50);
    }());

    if (container.classList) container.classList.add('xnight-sticker-hover');

    var host = container;
    host.addEventListener('mouseenter', function () {
      try { player.play(); } catch (e) { /* ignore */ }
    });
    host.addEventListener('mouseleave', function () {
      try { player.stop(); } catch (e) { /* ignore */ }
    });
    // Touch has no hover, so a tap plays one pass.
    host.addEventListener('touchstart', function () {
      try { player.play(); } catch (e) { /* ignore */ }
    }, { passive: true });
  }

  /**
   * Resolves once a `lottie-player` element can accept `load()`.
   *
   * Three things have to have happened, and on a cold page load none of them
   * have: the script from the CDN has to have run, the element has to have been
   * upgraded from an unknown tag into the custom element, and Lit has to have
   * rendered the container lottie draws into. Calling `load()` before that
   * leaves the player in its Error state, which renders as a warning glyph —
   * which is exactly what showed up on the first visit and never again, because
   * afterwards the definition was already in place.
   *
   * @returns {Promise<boolean>} whether the player is genuinely ready
   */
  function whenPlayerReady(player) {
    var ready = Promise.resolve();

    if (window.customElements && typeof customElements.whenDefined === 'function') {
      ready = customElements.whenDefined('lottie-player').catch(function () {});
    }

    return ready.then(function () {
      // whenDefined resolving does not mean this element has been upgraded:
      // upgrades are queued as custom element reactions. Forcing it here makes
      // `updateComplete` exist rather than being read off a plain element.
      if (window.customElements && typeof customElements.upgrade === 'function') {
        try { customElements.upgrade(player); } catch (e) { /* not upgradeable */ }
      }

      return waitForRender(player, 60);
    });
  }

  /**
   * Waits for Lit's first render, polling for `updateComplete` to appear.
   *
   * The property only exists once the element has been upgraded, and the upgrade
   * can land a frame or two after the definition does. A fixed single frame was
   * not enough on a cold load, so this gives it a bounded number of frames.
   */
  function waitForRender(player, framesLeft) {
    if (player.updateComplete && typeof player.updateComplete.then === 'function') {
      return player.updateComplete.then(function () { return true; }, function () { return true; });
    }

    // Already has somewhere to draw: good enough even without Lit's promise.
    if (player.shadowRoot) return Promise.resolve(true);

    if (framesLeft <= 0) return Promise.resolve(false);

    return nextFrame().then(function () {
      return waitForRender(player, framesLeft - 1);
    });
  }

  function nextFrame() {
    return new Promise(function (resolve) {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function () { resolve(); });
      else setTimeout(resolve, 16);
    });
  }

  /** Inflates a gzip buffer using DecompressionStream, with no dependency. */
  async function inflateGzip(buffer) {
    if (typeof DecompressionStream === 'undefined') {
      // Some .tgs files are served already inflated; try reading as text.
      return new TextDecoder().decode(buffer);
    }
    var stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
  }

  window.XNightSticker = {
    load: loadAnimation,
    prefetch: prefetchAnimation,
    placeholderHtml: stickerPlaceholderHtml,
    mount: mountPlayer,
    whenReady: whenPlayerReady,
    cache: stickerCache,
  };

  // =========================================================================
  // Saved Messages
  // =========================================================================

  /** Card for the conversation list, pinned above the real chats. */
  function savedChatRowHtml(count, lastText, timeStr) {
    return ''
      + '<div class="post-item clickable-user xnight-saved-row" onclick="openSavedMessages()">'
      + '  <div class="xnight-saved-avatar">' + XNightIcon.svg('bookmark', 24) + '</div>'
      + '  <div style="flex:1; min-width:0;">'
      + '    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">'
      + '      <span style="font-weight:800; font-size:15.5px; color:var(--text-main); line-height:1.2;">Избранное</span>'
      + (timeStr
        ? '      <span style="font-size:12px; color:var(--text-muted); opacity:0.8; font-weight:500;">' + timeStr + '</span>'
        : '')
      + '    </div>'
      + '    <div style="font-size:13.5px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">'
      + (lastText || (count ? count + ' сохранённых' : 'Здесь появятся ваши подарки и заметки'))
      + '    </div>'
      + '  </div>'
      + '</div>';
  }

  /**
   * Service message for a gift.
   *
   * `kind` is `gift_received`, `gift_upgraded` or `gift_transfer`; an upgraded
   * gift renders with its collectible backdrop and attribute rows.
   */
  function giftMessageHtml(msg, opts) {
    // Local aliases, so the helper does not depend on names that happen to be in
    // scope at the call site. `esc` was read as a free variable and threw on
    // every render, which is what stopped the chat and the reveal from opening.
    var esc = XNightUI.escapeText;
    // Unique per card: the id is what hydrateGiftMessages targets, and two cards
    // sharing one id would leave the second without an animation.
    var artId = 'xnightGiftArt_' + (artSeq += 1);

    var gift = msg.gift || {};
    var isUpgrade = msg.kind === 'gift_upgraded' || Boolean(gift.upgrade);
    var canUpgrade = Boolean(opts && opts.canUpgrade) && !isUpgrade;

    var giftName = gift.name || 'Подарок';
    if (!isUpgrade && /Original Gift/i.test(giftName)) {
      giftName = 'Коллекционный подарок';
    }

    var title = gift.upgrade && gift.upgrade.title
      ? esc(gift.upgrade.title)
      : (isUpgrade ? esc(gift.title || giftName || 'NFT Подарок') : esc(giftName));

    var isIncoming = Boolean(opts && opts.incoming);
    var topBannerHtml = '';
    if (msg.kind === 'gift_transfer' || msg.kind === 'gift_received' || msg.headerText) {
      var senderTag = '@' + esc(gift.senderLogin || msg.sender || '');
      var recipientTag = '@' + esc(gift.recipientLogin || msg.receiver || '');
      var bannerText = isIncoming ? ('Вам отправили подарок от ' + senderTag) : ('Вы отправили подарок ' + (gift.recipientLogin ? ('пользователю ' + recipientTag) : ''));
      topBannerHtml = '<div style="display: inline-flex; justify-content: center; align-items: center; margin-bottom: 6px;"><div class="xnight-gift-service-banner" style="font-size: 11.5px; font-weight: 800; color: var(--text-muted); background: var(--card-bg, rgba(255,255,255,0.06)); border: 1px solid var(--border-color); border-radius: 10px; padding: 3px 10px; text-align: center; line-height: 1.3; width: fit-content;">' + bannerText + '</div></div>';
    }

    var subtitle;
    if (isUpgrade) {
      subtitle = gift.model && gift.model.name
        ? esc(gift.model.name)
        : (gift.upgrade && gift.upgrade.model && gift.upgrade.model.name ? esc(gift.upgrade.model.name) : 'Уникальный коллекционный подарок');
    } else {
      subtitle = 'Обычный подарок';
    }

    var attrsHtml = '';
    var upgradeData = gift.upgrade || (gift.model ? gift : null);
    if (upgradeData && upgradeData.model) {
      attrsHtml = ''
        + '<div class="xnight-gift-attrs">'
        + attrRow('Модель', upgradeData.model)
        + attrRow('Фон', upgradeData.backdrop)
        + attrRow('Узор', upgradeData.pattern)
        + '</div>';
    }

    return ''
      + topBannerHtml
      + '<div class="xnight-gift-message' + (isUpgrade ? ' is-unique' : '') + '"'
      + '     data-gift-id="' + esc(gift.giftId || '') + '">'
      + (isUpgrade && window.XNightGiftArt ? window.XNightGiftArt.backdropHtml(gift.upgrade || gift, false) : '')
      + '  <div class="xnight-gift-message-inner">'
      + '    <div class="xnight-gift-message-art" id="' + artId + '"'
      + '         data-json="' + esc(gift.jsonUrl || '') + '"'
      + '         data-tgs="' + esc(gift.tgs || '') + '"'
      + '         data-img="' + esc(gift.img || '') + '">'
      + stickerPlaceholderHtml(96)
      + '    </div>'
      + '    <div class="xnight-gift-message-title">' + title + '</div>'
      + '    <div class="xnight-gift-message-sub">' + subtitle + '</div>'
      + (gift.comment
        ? '    <div class="xnight-gift-message-comment">' + esc(gift.comment) + '</div>'
        : '')
      + attrsHtml
      + (canUpgrade
        ? '    <button type="button" class="xnight-gift-message-btn"'
          + ' onclick="startGiftUpgrade(\'' + esc(gift.giftId) + '\')">Улучшить подарок</button>'
        : '')
      + '  </div>'
      + '</div>';
  }

  function attrRow(label, attr) {
    if (!attr) return '';
    var esc = XNightUI.escapeText;
    return '<div class="xnight-gift-attr-row xnight-tier-' + esc(attr.tier || 'common') + '">'
      + '<span>' + label + '</span>'
      + '<strong>' + esc(attr.name || '—') + '</strong>'
      + '<em>' + (attr.rarityPercent != null ? attr.rarityPercent + '%' : '') + '</em>'
      + '</div>';
  }

  /**
   * Starts the animations inside freshly-inserted gift cards.
   *
   * Model animations are ~200 KB each, so a long Saved Messages list must not
   * fetch all of them at once. Each card is loaded when it scrolls into view;
   * without IntersectionObserver everything loads immediately.
   */
  function hydrateGiftMessages(root) {
    var scope = root || document;
    hydrateBackdrops(scope);

    var arts = scope.querySelectorAll(
      '.xnight-gift-message-art[data-json], .xnight-gift-message-art[data-tgs]',
    );
    if (!arts.length) return;

    var supportsObserver = typeof IntersectionObserver !== 'undefined';
    var observer = null;

    function start(el) {
      var json = el.getAttribute('data-json') || '';
      var tgs = el.getAttribute('data-tgs') || '';
      var img = el.getAttribute('data-img') || '';
      el.removeAttribute('data-json');
      el.removeAttribute('data-tgs');
      loadAnimation(el, json, tgs, img, 96);
    }

    if (supportsObserver) {
      observer = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i += 1) {
          if (!entries[i].isIntersecting) continue;
          var el = entries[i].target;
          observer.unobserve(el);
          start(el);
        }
      }, {
        // Begin loading slightly before the card is visible.
        rootMargin: '200px 0px',
      });
    }

    for (var i = 0; i < arts.length; i += 1) {
      if (observer) observer.observe(arts[i]);
      else start(arts[i]);
    }
  }

  window.XNightSaved = {
    rowHtml: savedChatRowHtml,
    giftMessageHtml: giftMessageHtml,
    hydrate: hydrateGiftMessages,
  };
}());
