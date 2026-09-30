/**
 * Shared helpers for the casino pages: API calls, formatting, toasts and gift
 * artwork. Loaded after /auth-client.js, which attaches the session token to
 * every /api/ request.
 */
(function () {
  'use strict';

  // Same theme as the messenger (its setting lives in localStorage).
  try {
    if (localStorage.getItem('xnight_theme') === 'light') document.documentElement.classList.add('light-theme');
  } catch (e) { /* storage blocked: stay dark */ }

  var fmtInt = new Intl.NumberFormat('ru-RU');

  function fmt(n) {
    return fmtInt.format(Math.floor(Number(n) || 0));
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function api(path, body, method) {
    var opts = { method: method || (body ? 'POST' : 'GET'), headers: {} };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch('/api' + path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.error || ('Ошибка ' + res.status));
          err.status = res.status;
          err.code = data.code;
          err.data = data;
          // The casino went into maintenance while the page was open.
          if (data.code === 'maintenance') {
            try { window.dispatchEvent(new CustomEvent('casino-maintenance', { detail: data.maintenance || {} })); } catch (e) { /* old browsers */ }
          }
          throw err;
        }
        return data;
      });
    });
  }

  /**
   * Live link to the messenger's WebSocket. The balance and the gifts are the
   * same records in xnight and the casino; when the server announces a change
   * (a purchase, a market sale, a transfer, an admin grant…) `onChange` runs
   * so the open casino page reloads its state. Reconnects with back-off, and
   * also refreshes when the tab becomes visible again.
   */
  function live(onChange, onMessage) {
    var ws = null;
    var delay = 1000;
    var timer = null;
    var fire = function () {
      clearTimeout(timer);
      timer = setTimeout(onChange, 400);
    };
    function token() {
      try { return localStorage.getItem('xnight_session_token') || sessionStorage.getItem('xnight_session_token') || ''; } catch (e) { return ''; }
    }
    function connect() {
      var t = token();
      if (!t || !('WebSocket' in window)) return;
      try {
        ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?token=' + encodeURIComponent(t));
      } catch (e) { return; }
      ws.onopen = function () { delay = 1000; };
      ws.onmessage = function (e) {
        var d;
        try { d = JSON.parse(e.data); } catch (err) { return; }
        if (!d) return;
        if (onMessage) { try { onMessage(d); } catch (err) { /* page handler */ } }
        if (d.type === 'data_changed' && (d.section === 'users' || d.section === 'shop')) fire();
        else if (d.type === 'notification' || d.type === 'gift_received') fire();
      };
      ws.onclose = function () {
        ws = null;
        setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      };
    }
    connect();
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') fire();
    });
    window.addEventListener('focus', fire);
  }

  function toast(message, kind, html) {
    var box = document.getElementById('toasts');
    if (!box) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    if (html) el.innerHTML = html;
    else el.textContent = message;
    box.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, html ? 5200 : 3200);
    setTimeout(function () { el.remove(); }, html ? 5600 : 3600);
  }

  var TYPE_LABEL = { plain: 'Обычный', random: 'Улучшенный', black: 'Black' };

  // Pattern rings, as fractions of the box: count, radius, symbol size, opacity.
  // Mirrors the layout xnight-gifts.js paints on the messenger's gift cards.
  var RINGS = [
    [4, 0.2, 0.1, 0.28, -0.3],
    [6, 0.35, 0.082, 0.2, 0.18],
    [8, 0.5, 0.066, 0.12, 0.44],
  ];

  function patternHtml(url, color) {
    if (!url) return '';
    var out = '';
    RINGS.forEach(function (r) {
      for (var i = 0; i < r[0]; i += 1) {
        var a = r[4] + (i / r[0]) * Math.PI * 2;
        var x = 50 + Math.cos(a) * r[1] * 100;
        var y = 46 + Math.sin(a) * r[1] * 100;
        out += '<i style="left:' + x.toFixed(1) + '%;top:' + y.toFixed(1) + '%;width:' + (r[2] * 100) + '%;'
          + 'opacity:' + r[3] + ';background:' + esc(color) + ';'
          + '-webkit-mask-image:url(\'' + esc(url) + '\');mask-image:url(\'' + esc(url) + '\')"></i>';
      }
    });
    return '<span class="g-pattern">' + out + '</span>';
  }

  /**
   * Artwork for an owned gift (has `upgrade`) or a prize from the catalogue
   * (has `type`, and `backdrop`/`patternUrl` for the black kind).
   */
  function giftArt(g) {
    var up = g.upgrade;
    var backdrop = up ? up.backdrop : g.backdrop;
    var patternUrl = up ? up.pattern && up.pattern.symbolUrl : g.patternUrl;
    var img = up ? up.img : g.img;
    var cls = 'g-art';
    var style = '';

    if (backdrop) {
      style = 'background:radial-gradient(circle at 50% 46%,' + esc(backdrop.centerColor) + ' 0%,'
        + esc(backdrop.edgeColor) + ' 78%)';
    } else if (g.type === 'random' && !up) {
      cls += ' g-mystery';
    } else {
      cls += ' g-plain';
    }

    return '<div class="' + cls + '" style="' + style + '">'
      + (backdrop ? patternHtml(patternUrl, backdrop.patternColor) : '')
      + '<img src="' + esc(img) + '" alt="" loading="lazy">'
      + (g.type === 'random' && !up ? '<b class="g-q">?</b>' : '')
      + '</div>';
  }

  function giftTitle(g) {
    return g.upgrade ? g.upgrade.title : g.name;
  }

  function typeBadge(type) {
    return '<span class="g-type t-' + esc(type) + '">' + (TYPE_LABEL[type] || type) + '</span>';
  }

  function attrLine(g) {
    var up = g.upgrade;
    if (!up) return '';
    function part(label, a) {
      if (!a) return '';
      var pct = a.rarityPercent != null ? ' <em>' + a.rarityPercent + '%</em>' : '';
      return '<span><small>' + label + '</small>' + esc(a.name) + pct + '</span>';
    }
    return '<div class="g-attrs">' + part('Модель', up.model) + part('Фон', up.backdrop)
      + part('Узор', up.pattern) + '</div>';
  }

  function timeAgo(ts) {
    var d = new Date(typeof ts === 'number' ? ts : Date.parse(ts));
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  window.Casino = {
    cssVar: cssVar,
    api: api,
    live: live,
    fmt: fmt,
    esc: esc,
    toast: toast,
    giftArt: giftArt,
    giftTitle: giftTitle,
    typeBadge: typeBadge,
    attrLine: attrLine,
    timeAgo: timeAgo,
    TYPE_LABEL: TYPE_LABEL,
  };
})();
