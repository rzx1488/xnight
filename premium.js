/**
 * Premium — messenger side.
 *
 *   XNightPremium.badgeHtml(handle, user)  star next to the name, in the nick colour
 *   XNightPremium.open([login])            the Premium sheet: perks, plans, purchase
 *   XNightPremium.isActive(user)           used by the profile modules
 *
 * Also: the Premium section of the profile editor (cards of other profile
 * modules marked `data-premium-card` are gathered in it and locked without
 * Premium), saving Premium cosmetics to the account, and the shop card.
 * Prices and plans come from /api/premium; purchases go through the server.
 */
(function () {
  'use strict';

  var STAR_PATH = 'M55.6 9.8L62.3 19.6Q66.0 25.0 72.4 26.2L88.2 29.2Q98.0 31.0 91.4 38.5L79.8 51.6Q75.5 56.5 76.7 62.9L79.6 78.2Q81.5 88.0 72.3 84.1L56.0 77.1Q50.0 74.5 44.0 77.1L28.2 84.0Q19.0 88.0 21.1 78.2L24.3 63.4Q25.0 60.0 28.2 58.5L52.9 46.8Q54.5 46.0 52.8 46.1L21.5 48.2Q17.5 48.5 14.8 45.5L8.6 38.5Q2.0 31.0 11.8 29.2L27.6 26.2Q34.0 25.0 37.7 19.6L44.4 9.8Q50.0 1.5 55.6 9.8Z';
  var DEFAULT_COLOR = '#55a4df';

  var esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n) { return new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0)); };
  var notify = function (t, e) { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(t, e); };
  var clean = function (h) { return String(h || '').trim().replace(/^@+/, '').toLowerCase(); };

  function me() {
    try {
      if (typeof window.getFreshActiveUser === 'function') return window.getFreshActiveUser();
      if (typeof window.getActiveSession === 'function') return window.getActiveSession();
    } catch (e) { /* not signed in */ }
    return null;
  }

  function findUser(handle) {
    var h = clean(handle);
    if (!h) return null;
    try { return typeof window.findUserByLogin === 'function' ? window.findUserByLogin(h) : null; } catch (e) { return null; }
  }

  function isActive(u) {
    var p = u && u.premium;
    if (!p || !p.active) return false;
    if (p.forever) return true;
    var t = Date.parse(p.until);
    return !t || t > Date.now();
  }

  function colorFor(u) {
    var raw = u && /^#[0-9a-f]{3,6}$/i.test(String(u.handleColor || '')) ? u.handleColor : '';
    if (!raw) return DEFAULT_COLOR;
    try {
      var adapted = typeof window.getAdaptedHandleColor === 'function' ? window.getAdaptedHandleColor(raw) : null;
      return adapted || raw;
    } catch (e) { return raw; }
  }

  function starSvg(cls) {
    return '<svg class="' + (cls || 'lp-star') + '" viewBox="0 0 100 100" aria-hidden="true"><path fill="currentColor" d="' + STAR_PATH + '"/></svg>';
  }

  function badgeHtml(handle, userObj) {
    var u = userObj && userObj.login ? userObj : findUser(handle);
    if (!isActive(u)) return '';
    var login = esc(clean(u.login)).replace(/'/g, '');
    return '<span class="lp-badge" role="img" aria-label="Premium" title="Premium" style="--lp-c:' + esc(colorFor(u)) + '"'
      + ' onclick="event.stopPropagation();XNightPremium.open(\'' + login + '\')">' + starSvg() + '</span>';
  }

  function fmtDate(iso) {
    var t = Date.parse(iso);
    if (!t) return '';
    return new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function statusText(u) {
    var p = u && u.premium;
    if (!isActive(u)) return '';
    if (p.forever) return 'Бессрочно';
    return 'Активен до ' + fmtDate(p.until);
  }

  async function api(path, body) {
    var res = await fetch('/api/premium' + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    var d = {};
    try { d = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
    return d;
  }

  function applyUser(user) {
    if (!user) return;
    try {
      if (typeof window.setActiveSession === 'function') window.setActiveSession(user);
      if (typeof window.getUsers === 'function' && typeof window.saveUsers === 'function') {
        var list = window.getUsers();
        var i = list.findIndex(function (u) { return clean(u.login) === clean(user.login); });
        if (i !== -1) { list[i] = user; window.saveUsers(list); }
      }
      if (typeof window.updateUserPointsDisplay === 'function') window.updateUserPointsDisplay();
      if (typeof window.updateSidebarProfile === 'function') window.updateSidebarProfile();
    } catch (e) { /* the next sync catches up */ }
    refreshSurfaces();
  }

  function refreshSurfaces() {
    try {
      var profile = document.getElementById('profileTabContent');
      if (profile && profile.classList.contains('active') && typeof window.renderProfileView === 'function') window.renderProfileView();
    } catch (e) { /* ignore */ }
    gateEditor();
    renderStoreCard();
  }

  // -------------------------------------------------------------------------
  // Perks
  // -------------------------------------------------------------------------
  var I = {
    star: '<svg viewBox="0 0 100 100"><path fill="currentColor" d="' + STAR_PATH + '"/></svg>',
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h16v2M9 19h6M12 5v14"/></svg>',
    ring: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/></svg>',
    sparkle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.1-4-7.6-9-7.6z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 16l5-5 4 4 3-3 6 6"/></svg>',
    film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4"/></svg>',
    cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17a4 4 0 0 1-.6-8A6 6 0 0 1 18 9.5a3.8 3.8 0 0 1-.5 7.5z"/><path d="M8 20l1-1.5M12 21l1-1.5M16 20l1-1.5"/></svg>',
  };

  var PERKS = [
    ['star', 'Звезда Premium', 'Значок рядом с ником — всегда в цвет вашего ника'],
    ['text', 'Градиент ника', 'Двухцветное имя и анимированный перелив'],
    ['ring', 'Рамки аватара', 'Soft, Glow и Gradient — свои цвета и сила свечения'],
    ['sparkle', 'Декорации и пресеты', 'Звёзды вокруг аватарки и 6 готовых стилей'],
    ['palette', 'Оттенок профиля', 'Graphite, Navy, Plum и свой цвет карточки'],
    ['image', 'Фото фона профиля', 'Своё фото под баннером с эффектами'],
    ['film', 'Эффекты баннера', 'Blur, Grain, Vignette и Cinematic'],
    ['cloud', 'Динамика профиля', 'Дождь, снег, туман, звёзды, параллакс и шрифты'],
  ];

  // -------------------------------------------------------------------------
  // Sheet
  // -------------------------------------------------------------------------
  var sheet = null;
  var S = { store: null, plan: null, busy: false, target: null };

  function ensureSheet() {
    if (sheet) return sheet;
    sheet = document.createElement('div');
    sheet.className = 'lp-overlay';
    sheet.innerHTML = '<div class="lp-sheet" role="dialog" aria-modal="true" aria-label="Premium">'
      + '<button type="button" class="lp-close" aria-label="Закрыть">&times;</button>'
      + '<div class="lp-hero"><div class="lp-rays"></div><div class="lp-sparks"></div>'
      + '<div class="lp-hero-star">' + starSvg('lp-star') + '</div></div>'
      + '<div class="lp-body"></div></div>';
    sheet.addEventListener('click', function (e) { if (e.target === sheet) close(); });
    sheet.querySelector('.lp-close').addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sheet.classList.contains('is-open')) close(); });
    var sparks = '';
    for (var i = 0; i < 14; i += 1) {
      sparks += '<i style="--x:' + ((i * 37 + 9) % 96) + '%;--y:' + ((i * 53 + 17) % 88) + '%;--d:' + (i % 7) * 0.45 + 's;--s:' + (0.5 + (i % 4) * 0.25) + '"></i>';
    }
    sheet.querySelector('.lp-sparks').innerHTML = sparks;
    document.body.appendChild(sheet);
    return sheet;
  }

  function close() {
    if (!sheet) return;
    sheet.classList.remove('is-open');
    setTimeout(function () { if (!sheet.classList.contains('is-open')) sheet.style.display = 'none'; }, 220);
  }

  async function open(login) {
    ensureSheet();
    var self = me();
    var target = login ? findUser(login) : null;
    S.target = target && self && clean(target.login) !== clean(self.login) ? target : null;
    sheet.style.display = 'flex';
    requestAnimationFrame(function () { sheet.classList.add('is-open'); });
    paint();
    try {
      var d = await api('');
      S.store = d.store;
      if (!S.plan || !S.store.plans.some(function (p) { return p.id === S.plan; })) {
        var plans = S.store.plans;
        S.plan = plans.length ? (plans[1] || plans[0]).id : null;
      }
    } catch (e) {
      S.store = S.store || { enabled: false, plans: [], status: null };
    }
    paint();
  }

  function planRow(p, base) {
    var perMonth = p.days >= 60 ? Math.round(p.price / (p.days / 30)) : 0;
    var save = base && p.days > base.days ? Math.round((1 - (p.price / p.days) / (base.price / base.days)) * 100) : 0;
    return '<button type="button" class="lp-plan' + (S.plan === p.id ? ' is-on' : '') + '" data-plan="' + esc(p.id) + '">'
      + '<span class="lp-radio"></span>'
      + '<span class="lp-plan-main"><b>' + esc(p.title) + '</b>'
      + (perMonth ? '<small>' + fmt(perMonth) + ' nights / мес</small>' : '<small>' + p.days + ' дн.</small>') + '</span>'
      + (save >= 5 ? '<span class="lp-save">−' + save + '%</span>' : '')
      + '<span class="lp-price">' + fmt(p.price) + '<small>nights</small></span></button>';
  }

  function paint() {
    if (!sheet) return;
    var self = me();
    var owner = S.target || self;
    var color = colorFor(owner || {});
    sheet.querySelector('.lp-sheet').style.setProperty('--lp-c', color);
    var body = sheet.querySelector('.lp-body');
    var active = isActive(self);
    var st = S.store;
    var html = '';

    if (S.target) {
      var tName = esc(S.target.name || S.target.login);
      html += '<h2 class="lp-title">Premium</h2>'
        + (isActive(S.target)
          ? '<p class="lp-lead"><b>' + tName + '</b> пользуется Premium — звездой у ника и расширенной кастомизацией профиля.</p>'
          : '<p class="lp-lead">Звезда у ника и расширенная кастомизация профиля.</p>');
    } else {
      html += '<h2 class="lp-title">Premium</h2>'
        + '<p class="lp-lead">' + (active ? 'Вся кастомизация профиля уже ваша. Спасибо, что поддерживаете XNight!' : 'Звезда у ника и вся кастомизация профиля: градиенты, рамки, фон, эффекты и динамика.') + '</p>';
    }
    if (active && !S.target) html += '<div class="lp-status">' + starSvg('lp-status-star') + esc(statusText(self)) + '</div>';

    html += '<div class="lp-perks">' + PERKS.map(function (p) {
      return '<div class="lp-perk"><span class="lp-perk-ico">' + I[p[0]] + '</span><span><b>' + esc(p[1]) + '</b><small>' + esc(p[2]) + '</small></span></div>';
    }).join('') + '</div>';

    var foot = '';
    if (!st) {
      html += '<div class="lp-plans"><div class="lp-skel"></div><div class="lp-skel"></div></div>';
    } else if (!self) {
      foot = '<button type="button" class="lp-buy" disabled>Войдите, чтобы оформить</button>';
    } else if (st.status && st.status.forever) {
      foot = '<button type="button" class="lp-buy is-ghost" data-act="customize">Настроить профиль</button>';
    } else if (!st.enabled || !st.plans.length) {
      html += '<div class="lp-closed">Продажа Premium сейчас закрыта</div>';
      if (active) foot = '<button type="button" class="lp-buy is-ghost" data-act="customize">Настроить профиль</button>';
    } else {
      var base = st.plans.slice().sort(function (a, b) { return a.days - b.days; })[0];
      html += '<div class="lp-section-title">' + (active ? 'Продлить' : 'Выберите срок') + '</div>'
        + '<div class="lp-plans">' + st.plans.map(function (p) { return planRow(p, base); }).join('') + '</div>';
      var plan = st.plans.find(function (p) { return p.id === S.plan; }) || st.plans[0];
      var bal = st.balance == null ? 0 : st.balance;
      var short = bal < plan.price;
      foot = '<button type="button" class="lp-buy" data-act="buy"' + (S.busy ? ' disabled' : '') + '>'
        + (S.busy ? 'Оформляем…' : (active ? 'Продлить за ' : 'Оформить за ') + fmt(plan.price) + ' nights') + '</button>'
        + '<div class="lp-balance' + (short ? ' is-short' : '') + '">Баланс: ' + fmt(bal) + ' nights'
        + (short ? ' · не хватает ' + fmt(plan.price - bal) : '') + '</div>'
        + (active ? '<button type="button" class="lp-link" data-act="customize">Настроить профиль</button>' : '');
    }
    body.innerHTML = html + (foot ? '<div class="lp-foot">' + foot + '</div>' : '');

    body.querySelectorAll('[data-plan]').forEach(function (b) {
      b.addEventListener('click', function () { S.plan = b.getAttribute('data-plan'); paint(); });
    });
    var buyBtn = body.querySelector('[data-act="buy"]');
    if (buyBtn) buyBtn.addEventListener('click', buy);
    body.querySelectorAll('[data-act="customize"]').forEach(function (b) { b.addEventListener('click', customize); });
  }

  function customize() {
    close();
    if (typeof window.openFullEditProfilePage === 'function') {
      window.openFullEditProfilePage();
      setTimeout(function () {
        var sec = document.getElementById('lpEditor');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 250);
    }
  }

  async function buy() {
    if (S.busy || !S.plan) return;
    var plan = S.store.plans.find(function (p) { return p.id === S.plan; });
    if (plan && S.store.balance != null && S.store.balance < plan.price) {
      notify('Недостаточно nights: нужно ' + fmt(plan.price) + ', у вас ' + fmt(S.store.balance), true);
      return;
    }
    S.busy = true;
    paint();
    try {
      var d = await api('/buy', { plan: S.plan });
      S.store = d.store;
      applyUser(d.user);
      S.busy = false;
      paint();
      celebrate();
      notify('Premium активен — ' + statusText(d.user).toLowerCase());
    } catch (e) {
      S.busy = false;
      paint();
      notify(e.message || 'Не удалось оформить Premium', true);
    }
  }

  function celebrate() {
    var star = sheet && sheet.querySelector('.lp-hero-star');
    if (star) {
      star.classList.remove('is-pop');
      void star.offsetWidth;
      star.classList.add('is-pop');
    }
    try { if (window.XNightConfetti && star) window.XNightConfetti.celebrate(star, 160); } catch (e) { /* optional */ }
  }

  // -------------------------------------------------------------------------
  // Profile editor
  // -------------------------------------------------------------------------
  var CARD_ORDER = ['lpCardPresets', 'lpCardNameGradient', 'lpCardFrame', 'v9DecoCard', 'lpCardTheme', 'v25HeaderBgCard', 'v33DynamicsCard'];

  function gateEditor() {
    var sec = document.getElementById('lpEditor');
    var body = document.getElementById('lpEditorBody');
    if (!sec || !body) return;
    CARD_ORDER.forEach(function (id) {
      var card = document.getElementById(id);
      if (card) body.appendChild(card);
    });
    document.querySelectorAll('#editProfilePageTabContent [data-premium-card]').forEach(function (card) {
      if (card.parentElement !== body) body.appendChild(card);
    });

    var self = me();
    var on = isActive(self);
    sec.classList.toggle('is-locked', !on);
    sec.style.setProperty('--lp-c', colorFor(self || {}));
    if (on) body.removeAttribute('inert'); else body.setAttribute('inert', '');

    var head = document.getElementById('lpEditorHead');
    if (head) {
      head.innerHTML = '<span class="lp-editor-star">' + starSvg('lp-star') + '</span>'
        + '<span class="lp-editor-copy"><b>Premium</b><small>'
        + (on ? esc(statusText(self)) + ' · оформление видят все' : 'Градиенты, рамки, фон, эффекты и динамика профиля') + '</small></span>'
        + '<button type="button" class="lp-editor-btn" onclick="XNightPremium.open()">' + (on ? 'Продлить' : 'Оформить') + '</button>';
    }
    var lock = sec.querySelector('.lp-lock');
    if (!on && !lock) {
      lock = document.createElement('button');
      lock.type = 'button';
      lock.className = 'lp-lock';
      lock.innerHTML = '<span class="lp-lock-pill">' + starSvg('lp-star') + 'Доступно в Premium</span>';
      lock.addEventListener('click', function () { open(); });
      sec.appendChild(lock);
    } else if (on && lock) {
      lock.remove();
    }

    // Inline Premium controls inside free cards (the banner preset): the
    // buttons are locked, the Premium tag in their title opens the sheet.
    document.querySelectorAll('#editProfilePageTabContent [data-premium-inline]').forEach(function (el) {
      el.classList.toggle('lp-inline-locked', !on);
      el.querySelectorAll('.v9-style-row').forEach(function (row) {
        if (on) row.removeAttribute('inert'); else row.setAttribute('inert', '');
      });
      var title = el.firstElementChild;
      var tag = el.querySelector('.lp-inline-tag');
      if (!tag && title) {
        tag = document.createElement('button');
        tag.type = 'button';
        tag.className = 'lp-inline-tag';
        tag.innerHTML = starSvg('lp-star') + 'Premium';
        tag.addEventListener('click', function () { open(); });
        title.appendChild(tag);
      }
      if (tag) tag.style.display = on ? 'none' : '';
    });
  }

  function editorCosmetics() {
    var val = function (id, d) { var e = document.getElementById(id); return e ? e.value : d; };
    var chk = function (id, d) { var e = document.getElementById(id); return e ? !!e.checked : d; };
    return {
      avatarDecoration: val('v9AvatarDecoration', 'none'),
      animatedGradient: chk('v9AnimatedGradient', false),
      nameAnimation: val('xnNameAnim', 'none'),
      nameAnimationSpeed: val('xnNameAnimSpeed', 'normal'),
      bannerEffect: val('pageBannerEffect', 'none'),
      dynamics: {
        motion: chk('v33Motion', false),
        avatarHover: chk('v33AvatarHover', true),
        mood: val('v33Mood', 'none'),
        font: val('v33Font', 'default'),
      },
    };
  }

  async function saveCosmetics() {
    if (!isActive(me())) return;
    try {
      var res = await fetch('/api/premium/cosmetics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ premiumCosmetics: editorCosmetics() }),
      });
      var d = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
      applyUser(d.user);
    } catch (e) {
      notify('Premium-оформление не сохранилось: ' + (e.message || 'ошибка сети'), true);
    }
  }

  function hookProfile() {
    var H = window.ProfileHooks;
    if (!H || typeof H.on !== 'function') return false;
    H.on('editorOpen', 'xnight-premium', function () {
      gateEditor();
      setTimeout(gateEditor, 0);
      setTimeout(gateEditor, 120);
    }, { priority: 900 });
    H.on('afterSave', 'xnight-premium', function () { return saveCosmetics(); }, { priority: 900 });
    return true;
  }

  // -------------------------------------------------------------------------
  // Shop card
  // -------------------------------------------------------------------------
  function renderStoreCard() {
    var host = document.getElementById('xnightPremiumStore');
    if (!host) return;
    var self = me();
    var on = isActive(self);
    host.innerHTML = '<button type="button" class="lp-shop-card" style="--lp-c:' + esc(colorFor(self || {})) + '" onclick="XNightPremium.open()">'
      + '<span class="lp-shop-star">' + starSvg('lp-star') + '</span>'
      + '<span class="lp-shop-copy"><b>Premium</b><small>'
      + (on ? esc(statusText(self)) : 'Звезда у ника, градиенты, рамки, фон и эффекты профиля') + '</small></span>'
      + '<span class="lp-shop-cta">' + (on ? 'Продлить' : 'Оформить') + '</span></button>';
  }

  function hookShop() {
    var orig = window.renderShopItems;
    if (typeof orig !== 'function') return false;
    if (orig.__xnightPremium) return true;
    var wrapped = function () {
      var r = orig.apply(this, arguments);
      renderStoreCard();
      return r;
    };
    wrapped.__xnightPremium = true;
    Object.keys(orig).forEach(function (k) { wrapped[k] = orig[k]; });
    window.renderShopItems = wrapped;
    return true;
  }

  function init() {
    renderStoreCard();
    if (!hookShop()) {
      var shopTries = 0;
      var st = setInterval(function () { if (hookShop() || ++shopTries > 40) clearInterval(st); }, 250);
    }
    if (!hookProfile()) {
      var tries = 0;
      var t = setInterval(function () { if (hookProfile() || ++tries > 80) clearInterval(t); }, 250);
    }
    // Premium can lapse or be granted while the page is open.
    window.addEventListener('focus', function () { renderStoreCard(); });
  }

  window.XNightPremium = {
    isActive: isActive,
    colorFor: colorFor,
    starSvg: starSvg,
    badgeHtml: badgeHtml,
    open: open,
    close: close,
    refresh: refreshSurfaces,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
