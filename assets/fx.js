/**
 * Visual effects in the spirit of reactbits.dev, rewritten as vanilla JS/CSS
 * (XNight is not a React app). All effects respect prefers-reduced-motion and
 * degrade to nothing if something is unavailable.
 *
 *   - Aurora: a slow animated gradient glow behind the dark theme.
 *   - Click spark: particles burst from every click/tap.
 *   - Shiny text: a sweeping sheen across the brand wordmark.
 *   - Tilt + glow: cards lean toward the pointer with a soft highlight.
 *   - Accent picker: a row of swatches (in Settings) that recolours the UI,
 *     saved per browser.
 */
(function () {
  'use strict';

  var reduce = false;
  try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  // ----------------------------------------------------------- accent colour
  var ACCENTS = {
    violet: '#8b7bff', ocean: '#38bdf8', mint: '#2dd4bf', rose: '#fb7185',
    gold: '#f5b942', lime: '#a3e635', fuchsia: '#e879f9', red: '#ef4444',
  };
  function applyAccent(hex) {
    if (!hex) return;
    var root = document.documentElement;
    root.style.setProperty('--xn-accent', hex);
    root.style.setProperty('--xn-accent-strong', hex);
    root.style.setProperty('--xn-accent-text', hex);
    root.style.setProperty('--btn-primary-bg', hex);
    root.style.setProperty('--xn-accent-soft', hexA(hex, 0.16));
    root.style.setProperty('--xn-accent-line', hexA(hex, 0.38));
  }
  function hexA(hex, a) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function savedAccent() { try { return localStorage.getItem('xn_accent') || ''; } catch (e) { return ''; } }
  function setAccent(hex) { try { localStorage.setItem('xn_accent', hex); } catch (e) {} applyAccent(hex); paintSwatches(); }

  function paintSwatches() {
    var cur = savedAccent();
    document.querySelectorAll('.xn-accent-sw').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.hex === cur || (!cur && b.dataset.hex === ACCENTS.violet));
    });
  }

  // Inject the accent picker into the Settings modal (first pane) when present.
  function injectAccentPicker() {
    var pane = document.querySelector('#settingsModal .settings-pane');
    if (!pane || pane.querySelector('.xn-accent-wrap')) return;
    var wrap = document.createElement('div');
    wrap.className = 'xn-accent-wrap';
    wrap.innerHTML = '<div class="xn-accent-title">Акцентный цвет</div><div class="xn-accent-row">'
      + Object.keys(ACCENTS).map(function (k) {
        return '<button type="button" class="xn-accent-sw" data-hex="' + ACCENTS[k] + '" style="background:' + ACCENTS[k] + '" aria-label="' + k + '"></button>';
      }).join('') + '</div>';
    pane.insertBefore(wrap, pane.firstChild);
    wrap.querySelectorAll('.xn-accent-sw').forEach(function (b) { b.onclick = function () { setAccent(b.dataset.hex); }; });
    paintSwatches();
  }

  // --------------------------------------------------------------- aurora bg
  function aurora() {
    if (document.getElementById('xn-aurora')) return;
    var el = document.createElement('div');
    el.id = 'xn-aurora';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<span></span><span></span><span></span>';
    document.body.appendChild(el);
  }

  // ------------------------------------------------------------- click spark
  function clickSpark(x, y) {
    if (reduce) return;
    var n = 8;
    var hue = getComputedStyle(document.documentElement).getPropertyValue('--xn-accent') || '#8b7bff';
    for (var i = 0; i < n; i++) {
      var s = document.createElement('span');
      s.className = 'xn-spark';
      var ang = (Math.PI * 2 * i) / n + Math.random() * 0.4;
      var dist = 26 + Math.random() * 20;
      s.style.left = x + 'px';
      s.style.top = y + 'px';
      s.style.background = hue;
      s.style.setProperty('--dx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      s.style.setProperty('--dy', (Math.sin(ang) * dist).toFixed(1) + 'px');
      document.body.appendChild(s);
      // eslint-disable-next-line no-loop-func
      s.addEventListener('animationend', function () { this.remove(); });
    }
  }

  // -------------------------------------------------------------- card tilt
  var tiltBound = false;
  function bindTilt() {
    if (tiltBound || reduce) return;
    tiltBound = true;
    document.addEventListener('pointermove', function (e) {
      var card = e.target.closest && e.target.closest('.post-item, .telegram-gift-card-box, .public-card');
      if (!card) return;
      var r = card.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5;
      var py = (e.clientY - r.top) / r.height - 0.5;
      card.style.setProperty('--tiltX', (py * -4).toFixed(2) + 'deg');
      card.style.setProperty('--tiltY', (px * 4).toFixed(2) + 'deg');
      card.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
      card.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
      card.classList.add('xn-tilt');
    }, { passive: true });
    document.addEventListener('pointerleave', function (e) {
      var card = e.target.closest && e.target.closest('.xn-tilt');
      if (card) { card.classList.remove('xn-tilt'); card.style.removeProperty('--tiltX'); card.style.removeProperty('--tiltY'); }
    }, true);
  }

  // --------------------------------------------------------------- shiny brand
  function shiny() {
    document.querySelectorAll('.twitter-brand-name, .box-logo-text, #viewHeaderTitle').forEach(function (el) {
      el.classList.add('xn-shiny');
    });
  }

  // ------------------------------------------------------------------- boot
  function init() {
    applyAccent(savedAccent() || ACCENTS.violet);
    if (!reduce) aurora();
    shiny();
    bindTilt();
    document.addEventListener('click', function (e) {
      // Skip when clicking inside inputs so typing stays calm.
      if (e.target.closest && e.target.closest('input, textarea, select')) return;
      clickSpark(e.clientX, e.clientY);
    }, true);
    // Settings open later; keep trying to inject the accent picker.
    var mo = new MutationObserver(function () { injectAccentPicker(); shiny(); });
    mo.observe(document.body, { childList: true, subtree: true });
    injectAccentPicker();
  }
  window.XNightFX = { setAccent: setAccent };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
