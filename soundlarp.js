/**
 * Soundlarp (soundlarp.online — music by independent artists) in the messenger.
 *
 *   xnightRichText(text, mentions)   escaped text where soundlarp.online links
 *                                  become inline Soundlarp chips (and @mentions
 *                                  profile links when `mentions` is set)
 *   xnightLinkCards(text)            a Soundlarp card for the first such link,
 *                                  shown under a post or a message
 *   Soundlarp.open([url])          opens Soundlarp in a new tab
 *
 * Plus the «Soundlarp» item in the sidebar and the mobile menu (app.html).
 */
(function () {
  'use strict';

  var HOME = 'https://soundlarp.online';
  var URL_RE = /(?:https?:\/\/)?(?:www\.)?soundlarp\.(?:online|com)(?:\/[^\s<>"'`]*)?/gi;
  var TRAIL_RE = /[.,!?;:)\]}»]+$/;

  var LINK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1 1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1-1"/></svg>';
  var NOTE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
  var ARROW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

  function esc(v) {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(String(v == null ? '' : v));
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** Normalised https URL and a short path label, or null. */
  function parse(raw) {
    var s = String(raw || '').replace(TRAIL_RE, '');
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try {
      var u = new URL(s);
      var host = u.hostname.replace(/^www\./, '');
      if (host !== 'soundlarp.online' && host !== 'soundlarp.com') return null;
      var path = decodeURIComponent(u.pathname + u.search).replace(/\/+$/, '');
      return { href: 'https://' + host + u.pathname + u.search + u.hash, path: path };
    } catch (e) {
      return null;
    }
  }

  function mentionsHtml(escaped) {
    return escaped.replace(/@([A-Za-z0-9_]{4,8})/g, function (match, username) {
      return '<a class="mention-tag" onclick="event.stopPropagation(); openUserProfileDirectly(\'' + username + '\')" style="color: var(--theme-accent, #3b82f6); font-weight: 700; cursor: pointer; text-decoration: none;">@' + username + '</a>';
    });
  }

  function chipHtml(link, rawText) {
    var label = link.path ? 'Soundlarp · ' + (link.path.length > 28 ? link.path.slice(0, 27) + '…' : link.path) : 'Soundlarp';
    return '<a class="sl-inline" href="' + esc(link.href) + '" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="' + esc(rawText) + '">'
      + '<span class="sl-inline-ico">' + NOTE_SVG + '</span>' + esc(label) + '</a>';
  }

  function richText(text, mentions) {
    var src = String(text == null ? '' : text);
    if (!src) return '';
    var out = '';
    var last = 0;
    var plain = function (s) { var e = esc(s); return mentions ? mentionsHtml(e) : e; };
    src.replace(URL_RE, function (match, offset) {
      var trimmed = match.replace(TRAIL_RE, '');
      var link = parse(trimmed);
      if (!link) return match;
      out += plain(src.slice(last, offset)) + chipHtml(link, trimmed);
      last = offset + trimmed.length;
      return match;
    });
    return out + plain(src.slice(last));
  }

  function cardHtml(text) {
    var m = String(text || '').match(URL_RE);
    if (!m) return '';
    var link = parse(m[0]);
    if (!link) return '';
    return '<a class="sl-card" href="' + esc(link.href) + '" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">'
      + '<span class="sl-card-ico">' + LINK_SVG + '</span>'
      + '<span class="sl-card-copy"><b>Soundlarp</b><small>' + esc(link.path ? 'soundlarp.online' + link.path : 'Музыка независимых артистов') + '</small></span>'
      + '<span class="sl-card-go">' + ARROW_SVG + '</span></a>';
  }

  // -------------------------------------------------------------------------
  // Soundlarp inside the messenger: a «Soundlarp» tab with the site in a
  // frame. The frame is created once and kept, so music keeps playing while
  // the user goes to other tabs; a small pill leads back or closes it.
  // -------------------------------------------------------------------------
  var frame = null;
  var pill = null;
  var pending = null;

  function view() { return document.getElementById('soundlarpView'); }

  function mount(url) {
    var box = view();
    if (!box) return false;
    if (!box.firstChild) {
      box.innerHTML = '<div class="sl-view-head">'
        + '<span class="sl-card-ico">' + NOTE_SVG + '</span>'
        + '<span class="sl-view-copy"><b>Soundlarp</b><small>Музыка независимых артистов · играет, пока вы в xnight</small></span>'
        + '<a class="sl-view-ext" href="' + HOME + '" target="_blank" rel="noopener noreferrer" title="Открыть на сайте">Открыть на сайте ' + ARROW_SVG + '</a>'
        + '</div><div class="sl-view-frame"><div class="sl-view-loading">Загружаем Soundlarp…</div></div>';
    }
    var wrap = box.querySelector('.sl-view-frame');
    if (!frame) {
      frame = document.createElement('iframe');
      frame.className = 'sl-frame';
      frame.title = 'Soundlarp';
      frame.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; storage-access';
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.addEventListener('load', function () { wrap.classList.add('is-loaded'); });
      frame.src = url || HOME;
      wrap.appendChild(frame);
    } else if (url) {
      frame.src = url;
    }
    var ext = box.querySelector('.sl-view-ext');
    if (ext) ext.href = url || HOME;
    return true;
  }

  function showPill(show) {
    if (show && frame) {
      if (!pill) {
        pill = document.createElement('div');
        pill.className = 'sl-pill';
        pill.innerHTML = '<button type="button" class="sl-pill-back"><span class="sl-inline-ico">' + NOTE_SVG + '</span><span>Soundlarp</span><i class="sl-eq"><b></b><b></b><b></b></i></button>'
          + '<button type="button" class="sl-pill-x" aria-label="Закрыть Soundlarp" title="Закрыть и остановить">×</button>';
        pill.querySelector('.sl-pill-back').onclick = function () { if (typeof window.switchDockTab === 'function') window.switchDockTab('soundlarp'); };
        pill.querySelector('.sl-pill-x').onclick = closePlayer;
        document.body.appendChild(pill);
      }
      pill.hidden = false;
    } else if (pill) {
      pill.hidden = true;
    }
  }

  function closePlayer() {
    if (frame) { frame.remove(); frame = null; }
    var box = view();
    if (box) box.innerHTML = '';
    showPill(false);
  }

  function hookTabs() {
    var orig = window.switchDockTab;
    if (typeof orig !== 'function') return false;
    if (orig.__soundlarp) return true;
    var wrapped = function (tab) {
      var r = orig.apply(this, arguments);
      if (tab === 'soundlarp') { mount(pending); pending = null; showPill(false); }
      else showPill(true);
      return r;
    };
    wrapped.__soundlarp = true;
    Object.keys(orig).forEach(function (k) { wrapped[k] = orig[k]; });
    window.switchDockTab = wrapped;
    return true;
  }

  /** Opens Soundlarp inside xnight (or in a new tab where there is no messenger). */
  function open(url) {
    var link = url ? parse(url) : null;
    if (view() && typeof window.switchDockTab === 'function') {
      pending = link ? link.href : null;
      if (frame && pending) { frame.src = pending; pending = null; }
      window.switchDockTab('soundlarp');
      return;
    }
    window.open(link ? link.href : HOME, '_blank', 'noopener');
  }

  // Soundlarp links inside the messenger open the player instead of a new tab
  // (Ctrl/Cmd-click still opens a new one).
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.sl-inline, a.sl-card, a.sl-profile');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0 || !view()) return;
    e.preventDefault();
    e.stopPropagation();
    open(a.getAttribute('href'));
  }, true); // capture: the links stop propagation themselves

  if (!hookTabs()) {
    var tries = 0;
    var t = setInterval(function () { if (hookTabs() || ++tries > 60) clearInterval(t); }, 250);
  }

  // -------------------------------------------------------------------------
  // Account link (xnight ⇄ Soundlarp): see SOUNDLARP_CONNECT_RU.md
  // -------------------------------------------------------------------------
  var LINK = { status: null, loading: false };

  function api(path, body) {
    return fetch('/api/connect/soundlarp' + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) { return r.json().catch(function () { return {}; }); });
  }

  function linkBarHtml() {
    var s = LINK.status;
    if (!s) return '<span class="sl-link-state">…</span>';
    if (!s.enabled) return '';
    if (s.linked) {
      var p = s.profile || {};
      var who = p.username ? '@' + esc(p.username) : 'аккаунт привязан';
      return '<span class="sl-link-state is-on">' + NOTE_SVG + ' ' + who + '</span>'
        + '<button type="button" class="sl-link-btn is-ghost" data-sl="login" title="Войти в Soundlarp в этой вкладке">Войти</button>'
        + '<button type="button" class="sl-link-btn is-ghost" data-sl="unlink">Отвязать</button>';
    }
    return '<button type="button" class="sl-link-btn" data-sl="login">Войти через xnight</button>';
  }

  // -------------------------------------------------------------------------
  // Signing in to Soundlarp inside the tab. A site in a frame cannot use its
  // own login (third-party cookies, Google/Telegram pop-ups), and xnight pages
  // never load inside frames. So: the frame opens Soundlarp's connect page
  // with ?embed=1; Soundlarp posts {type:'xlarp:connect', redirect_uri, state}
  // to this window; xnight asks the user here (or, if the account is already
  // linked, just proceeds) and points the frame at redirect_uri?code=…, where
  // Soundlarp signs the user in. Protocol: SOUNDLARP_CONNECT_RU.md, §11.
  // -------------------------------------------------------------------------
  var DEFAULT_ORIGINS = ['https://soundlarp.online', 'https://www.soundlarp.online', 'https://soundlarp.com', 'https://www.soundlarp.com'];

  function embedLogin() {
    if (!LINK.status || !LINK.status.enabled) return;
    var u;
    try { u = new URL(LINK.status.connectUrl); } catch (e) { return; }
    u.searchParams.set('embed', '1');
    mount(u.href);
  }

  function frameTo(url) {
    if (!frame) mount(url);
    else frame.src = url;
  }

  function consentBox(info) {
    return new Promise(function (resolve) {
      var box = document.createElement('div');
      box.className = 'sl-consent';
      var u = info.user || {};
      box.innerHTML = '<div class="sl-consent-card" role="dialog" aria-modal="true" aria-label="Войти в Soundlarp">'
        + '<div class="sl-consent-logos"><span class="sl-card-ico">' + NOTE_SVG + '</span><i></i><img src="/logo.png" alt="xnight"></div>'
        + '<b>Войти в Soundlarp через xnight?</b>'
        + '<p>Soundlarp получит ' + esc((info.scopes || []).map(function (s) { return s.charAt(0).toLowerCase() + s.slice(1); }).join(', ')) + '. Пароль, почту, переписки и подарки — нет.</p>'
        + '<div class="sl-consent-who">' + esc(u.name || u.login || '') + ' <span>@' + esc(u.login || '') + '</span></div>'
        + '<button type="button" class="sl-link-btn" data-c="yes">Разрешить и войти</button>'
        + '<button type="button" class="sl-link-btn is-ghost" data-c="no">Отмена</button></div>';
      box.addEventListener('click', function (e) {
        var b = e.target.closest('[data-c]');
        if (!b && e.target !== box) return;
        box.remove();
        resolve(Boolean(b && b.dataset.c === 'yes'));
      });
      document.body.appendChild(box);
    });
  }

  function toast(text, isError) {
    if (typeof window.showCustomMessage === 'function') window.showCustomMessage(text, Boolean(isError));
  }

  var connecting = false;
  function handleConnect(req) {
    if (connecting) return;
    connecting = true;
    var qs = new URLSearchParams({ client_id: 'soundlarp', redirect_uri: req.redirect_uri, state: req.state });
    api('/describe?' + qs.toString()).then(function (info) {
      if (!info.success) throw new Error(info.error || 'Не удалось войти в Soundlarp');
      // Already linked: sign in straight away, like any «Войти через…» button.
      return (info.linked ? Promise.resolve(true) : consentBox(info)).then(function (ok) {
        return api(ok ? '/authorize' : '/deny', { redirect_uri: req.redirect_uri, state: req.state });
      });
    }).then(function (d) {
      if (!d.success || !d.redirect) throw new Error(d.error || 'Не удалось войти в Soundlarp');
      frameTo(d.redirect);
      loadLink();
    }).catch(function (err) {
      toast(err.message, true);
    }).then(function () { connecting = false; });
  }

  window.addEventListener('message', function (e) {
    var origins = (LINK.status && LINK.status.origins) || DEFAULT_ORIGINS;
    if (!frame || e.source !== frame.contentWindow || origins.indexOf(e.origin) === -1) return;
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    // Soundlarp sends 'xlarp:connect' / 'xlarp:linked'; accept the new names too.
    if (d.type === 'xlarp:connect' || d.type === 'xnight:connect') {
      var redirect = d.redirect_uri;
      var state = d.state;
      // Also accepts the full xnight connect URL Soundlarp would redirect to.
      if (!redirect && typeof d.url === 'string') {
        try {
          var cu = new URL(d.url, location.origin);
          redirect = cu.searchParams.get('redirect_uri');
          state = cu.searchParams.get('state');
        } catch (err) { return; }
      }
      if (typeof redirect !== 'string' || typeof state !== 'string') return;
      handleConnect({ redirect_uri: redirect, state: state });
    } else if (d.type === 'xlarp:linked' || d.type === 'xnight:linked') {
      // Soundlarp finished signing in — refresh the bar and the profile pill.
      loadLink();
    }
  });

  function renderLinkBar() {
    var head = document.querySelector('#soundlarpView .sl-view-head');
    if (!head) return;
    var bar = head.querySelector('.sl-link');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'sl-link';
      bar.addEventListener('click', function (e) {
        var b = e.target.closest('[data-sl]');
        if (!b) return;
        if (b.dataset.sl === 'login') {
          embedLogin();
        } else if (b.dataset.sl === 'unlink') {
          if (!window.confirm('Отвязать Soundlarp от аккаунта xnight?')) return;
          api('/unlink', {}).then(function (d) {
            if (d.link) LINK.status = d.link;
            renderLinkBar();
          });
        }
      });
      head.insertBefore(bar, head.querySelector('.sl-view-ext'));
    }
    bar.innerHTML = linkBarHtml();
  }

  function loadLink() {
    if (LINK.loading) return;
    LINK.loading = true;
    api('/status').then(function (d) {
      LINK.status = d.link || null;
      renderLinkBar();
    }).catch(function () { /* stays hidden */ }).then(function () { LINK.loading = false; });
  }

  /** «Soundlarp · @username» on the profile of an account that linked Soundlarp. */
  function profileHtml(u) {
    var s = u && u.soundlarp;
    if (!s || !s.linkedAt || !s.url) return '';
    var link = parse(s.url);
    if (!link) return '';
    return '<div class="sub-user-branch sl-profile-row"><a class="sl-profile" href="' + esc(link.href) + '" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">'
      + '<span class="sl-inline-ico">' + NOTE_SVG + '</span>'
      + '<span class="sl-profile-copy"><small>' + (s.artist ? 'Артист в Soundlarp' : 'Soundlarp') + '</small><b>'
      + esc(s.username ? '@' + s.username : (s.name || 'Профиль')) + '</b></span>'
      + '<span class="sl-card-go">' + ARROW_SVG + '</span></a></div>';
  }

  // Refresh the link state whenever the tab opens (it may have changed on Soundlarp).
  var baseMount = mount;
  mount = function (url) {
    var r = baseMount(url);
    loadLink();
    return r;
  };

  // Came back from the xnight login in the middle of linking: continue.
  function resumeConnect() {
    var raw = null;
    try { raw = localStorage.getItem('xnight_pending_connect'); } catch (e) { return; }
    if (!raw) return;
    var item = null;
    try { item = JSON.parse(raw); } catch (e) { item = { url: raw, at: Date.now() }; }
    var session = null;
    try { session = typeof window.getActiveSession === 'function' ? window.getActiveSession() : null; } catch (e) { /* not ready */ }
    if (!session || !session.login) return;
    try { localStorage.removeItem('xnight_pending_connect'); } catch (e) { /* ignore */ }
    if (!item || !item.url || Date.now() - Number(item.at || 0) > 15 * 60 * 1000) return;
    var u;
    try { u = new URL(item.url, location.origin); } catch (e) { return; }
    if (u.origin === location.origin && u.pathname === '/connect/soundlarp') location.href = u.href;
  }
  setTimeout(resumeConnect, 1200);

  window.xnightRichText = richText;
  window.xnightLinkCards = cardHtml;
  window.Soundlarp = { open: open, close: closePlayer, parse: parse, richText: richText, cardHtml: cardHtml, profileHtml: profileHtml, HOME: HOME };
})();
