/**
 * Anonymous numbers (+888) and market provenance in the messenger.
 *
 *   - the +888 store card at the top of the Shop tab;
 *   - numbers under the profile name, next to NFT usernames;
 *   - the number card (who owns it, where and for how much it was acquired,
 *     copy link / copy number), styled like the NFT username card;
 *   - "bought on <market> for N Larpton" under gifts bought on the market.
 *
 * Loaded after xnight-gifts.js; app.html calls into window.AnonNumbers.
 */
(function () {
  'use strict';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function api(path, body) {
    return fetch('/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (!res.ok) throw new Error(d.error || ('Ошибка ' + res.status));
        return d;
      });
    });
  }

  function toast(text) {
    if (typeof window.showCustomMessage === 'function') window.showCustomMessage(text);
  }

  function fmt(n) { return new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0)); }

  function dateStr(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) + ' в '
      + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  var TON = '<span style="width:17px;height:17px;border-radius:50%;background:url(\'https://getgems.io/_next/static/media/ton.799f4517.png\') center/cover no-repeat;display:inline-block;vertical-align:middle;margin:0 1px 1px 2px;"></span>';

  // -------------------------------------------------------------------------
  // Profile: numbers under the name
  // -------------------------------------------------------------------------
  var PHONE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
  var ARROW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

  // Each number is a pill card: gradient phone tile, caption, the number and
  // an arrow to its card. Beautiful numbers get a gold tile and a shimmer.
  function numbersHtml(u) {
    var list = Array.isArray(u && u.anonNumbers)
        ? u.anonNumbers
        : [];

    if (!list.length) return '';

    var adaptedCol =
        u
        && u.handleColor
        && typeof getAdaptedHandleColor === 'function'
            ? getAdaptedHandleColor(u.handleColor)
            : null;

    var numberStyle =
        adaptedCol
            ? 'cursor:pointer;color:' + esc(adaptedCol) + ' !important;'
            : 'cursor:pointer;';

    var items = list.map(function (n, i) {
      var number = esc(n.display || n.number || '');

      return ''
        + '<span style="white-space:nowrap;display:inline-block;margin-right:4px;vertical-align:middle;">'
        + '<span class="post-author-handle nft-handle anb-profile-number" '
        + 'style="' + numberStyle + '" '
        + 'onclick="event.stopPropagation(); AnonNumbers.open(\'' + esc(n.number) + '\')">'
        + number
        + '</span>'
        + (i < list.length - 1
            ? '<span style="opacity:.7;">,</span>'
            : '')
        + '</span>';
    }).join('');

    return ''
      + '<div class="sub-user-branch anb-row-plain" '
      + 'style="display:block;font-size:12.5px;font-weight:600;'
      + 'color:var(--text-muted);margin-top:3px;margin-bottom:2px;'
      + 'width:100%;line-height:1.5;">'

      + '<span style="display:inline-flex;align-items:center;gap:4px;'
      + 'margin-right:5px;vertical-align:middle;flex-shrink:0;">'

      + '<span style="opacity:.55;font-style:normal;font-weight:500;'
      + 'white-space:nowrap;">номера</span>'

      + '</span>'

      + '<span style="display:inline;vertical-align:middle;">'
      + items
      + '</span>'

      + '</div>';
  }

  // -------------------------------------------------------------------------
  // Number card (same look as the NFT username card)
  // -------------------------------------------------------------------------
  function close() {
    var m = document.getElementById('anonNumberModal');
    if (!m) return;
    m.style.opacity = '0';
    document.body.style.overflow = '';
    setTimeout(function () { m.style.display = 'none'; }, 220);
  }

  function copy(text, done) {
    var ok = function () { toast(done); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok).catch(function () { toast(text); });
    else toast(text);
  }

  function open(digits) {
    var m = document.getElementById('anonNumberModal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'anonNumberModal';
      m.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.55);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;transition:opacity .25s ease;opacity:0;';
      m.onclick = function (e) { if (e.target === m) close(); };
      document.body.appendChild(m);
    }
    m.innerHTML = '<div style="color:var(--text-muted);font-weight:600;">Загрузка…</div>';
    m.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(function () { m.style.opacity = '1'; });

    api('/numbers/info/' + encodeURIComponent(digits)).then(function (d) {
      var n = d.number;
      var owner = n.owner;
      var ownerUser = typeof window.findUserByLogin === 'function' ? window.findUserByLogin(owner.login) : null;
      var avatar = ownerUser && typeof window.getUserAvatarHtml === 'function' ? window.getUserAvatarHtml(ownerUser, 28)
        : '<div style="width:28px;height:28px;border-radius:50%;background:var(--input-bg);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;">' + esc((owner.login || 'U')[0].toUpperCase()) + '</div>';
      var got = n.source === 'admin' && !n.price
        ? 'Этот номер выдан на платформе <strong>' + esc(n.market) + '</strong> ' + esc(dateStr(n.acquiredAt))
        : 'Этот номер получен на платформе <strong>' + esc(n.market) + '</strong> ' + esc(dateStr(n.acquiredAt)) + ' за</span>'
          + '<span style="display:inline-flex;align-items:center;gap:4px;">' + TON + '<strong style="color:var(--text-main);">' + fmt(n.price) + ' Larpton</strong>';
      var link = location.origin + '/app#number-' + n.number;
      m.innerHTML = '<div class="nft-info-card" style="background:var(--card-bg,#121216);border-radius:28px;width:100%;max-width:400px;padding:30px 24px 24px;box-shadow:0 20px 60px rgba(0,0,0,.4);position:relative;border:1px solid var(--border-color,rgba(255,255,255,.1));text-align:center;color:var(--text-main,#fff);font-family:inherit;">'
        + '<button type="button" data-close style="position:absolute;top:16px;right:18px;width:32px;height:32px;border-radius:50%;border:none;background:transparent;color:var(--text-muted);font-size:22px;cursor:pointer;">&times;</button>'
        + '<div style="width:86px;height:86px;border-radius:50%;background:#1d9bf0;display:flex;align-items:center;justify-content:center;margin:10px auto 20px;color:#fff;box-shadow:0 8px 24px rgba(29,155,240,.25);">'
        + '<svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg></div>'
        + '<div style="font-size:17.5px;font-weight:800;line-height:1.38;margin-bottom:16px;letter-spacing:-.3px;"><span style="font-variant-numeric:tabular-nums;">' + esc(n.display) + '</span> — '
        + (n.number.indexOf('888') === 0 ? 'анонимный номер' : 'номер') + ', принадлежащий' + (n.pretty ? ' <span style="color:#f59e0b;">★</span>' : '') + '</div>'
        + '<div data-owner style="display:inline-flex;align-items:center;gap:8px;background:var(--input-bg);padding:5px 14px 5px 6px;border-radius:99px;margin-bottom:22px;cursor:pointer;border:1px solid var(--border-color);">'
        + avatar + '<span style="font-weight:700;font-size:14px;">' + esc(owner.name) + '</span></div>'
        + '<div style="font-size:14px;color:var(--text-muted);line-height:1.5;margin-bottom:26px;font-weight:500;display:inline-flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:2px;"><span>' + got + '</span></div>'
        + '<button type="button" data-copy-link style="background:#1d9bf0;color:#fff;font-size:15px;font-weight:700;padding:13px 20px;border-radius:16px;border:none;cursor:pointer;width:100%;margin-bottom:10px;font-family:inherit;box-shadow:0 4px 16px rgba(29,155,240,.25);">Скопировать ссылку</button>'
        + '<button type="button" data-copy-number style="background:transparent;color:var(--text-muted);font-size:14px;font-weight:700;padding:10px;border:none;cursor:pointer;width:100%;font-family:inherit;">Скопировать ' + esc(n.display) + '</button></div>';
      m.querySelector('[data-close]').onclick = close;
      m.querySelector('[data-copy-link]').onclick = function () { copy(link, 'Ссылка на ' + n.display + ' скопирована!'); };
      m.querySelector('[data-copy-number]').onclick = function () { copy(n.display, 'Номер ' + n.display + ' скопирован!'); };
      m.querySelector('[data-owner]').onclick = function () {
        close();
        if (typeof window.openUserProfileDirectly === 'function') window.openUserProfileDirectly(owner.login);
      };
    }).catch(function (err) {
      m.innerHTML = '<div style="background:var(--card-bg);border-radius:20px;padding:22px;color:var(--text-main);font-weight:700;">' + esc(err.message) + '</div>';
      setTimeout(close, 1600);
    });
  }

  // A shared link (#number-88801234567) opens the card once the app is up.
  function openFromHash() {
    var m = /^#number-(\d{5,15})$/.exec(location.hash || '');
    if (m) setTimeout(function () { open(m[1]); }, 600);
  }

  // -------------------------------------------------------------------------
  // Store card in the Shop tab
  // -------------------------------------------------------------------------
  var storeState = null;

  function renderStore() {
    var box = document.getElementById('anonNumbersStore');
    if (!box) return;
    api('/numbers/store').then(function (d) {
      storeState = d.store;
      var s = storeState;
      if (!s.enabled) { box.innerHTML = ''; return; }
      var soldOut = s.stock === 0;
      var limit = s.maxPerUser > 0 && s.owned >= s.maxPerUser;
      box.innerHTML = '<div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;background:var(--card-bg);border:1px solid var(--border-color);border-radius:22px;padding:16px 18px;margin:0 auto 18px;max-width:640px;text-align:left;">'
        + '<div style="width:56px;height:56px;border-radius:50%;background:#1d9bf0;display:flex;align-items:center;justify-content:center;color:#fff;flex:none;">'
        + '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg></div>'
        + '<div style="flex:1;min-width:180px;"><div style="font-weight:800;font-size:16px;color:var(--text-main);">Анонимный номер +888</div>'
        + '<div style="font-size:13px;color:var(--text-muted);line-height:1.45;">Случайный номер +888 в профиль. С шансом ' + (Math.round(s.prettyChance * 1000) / 10) + '% выпадет красивый — вроде +888 8888 8888.'
        + (s.stock > 0 ? ' Осталось: ' + fmt(s.stock) + '.' : soldOut ? ' Распроданы.' : '') + (s.maxPerUser > 0 ? ' У вас ' + s.owned + ' из ' + s.maxPerUser + '.' : '') + '</div></div>'
        + '<button type="button" id="anonNumberBuy" style="background:var(--btn-primary-bg);color:var(--btn-primary-text);border:none;border-radius:999px;padding:11px 18px;font-weight:800;font-family:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;" '
        + (soldOut || limit ? 'disabled' : '') + '>' + (soldOut ? 'Нет в наличии' : limit ? 'Лимит' : 'Купить за ' + fmt(s.price)) + '</button></div>';
      var btn = document.getElementById('anonNumberBuy');
      if (btn && !btn.disabled) btn.onclick = buy;
    }).catch(function () { box.innerHTML = ''; });
  }

  // -------------------------------------------------------------------------
  // Purchase dialog — the same flow as buying and upgrading a gift:
  // confirm (digits flicker like the upgrade preview) → the digits spin and
  // land on the number the server drew → the number's card with confetti.
  // -------------------------------------------------------------------------
  var DIGIT_ROWS = 22;

  function buildBuyModal() {
    var el = document.getElementById('anonBuyModal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'anonBuyModal';
    el.className = 'xnight-modal-overlay';
    el.innerHTML = '<div class="xnight-modal-card" role="dialog" aria-modal="true">'
      + '<button class="xnight-modal-close" type="button" aria-label="Закрыть" data-anb="close">'
      + '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'
      + '<div class="xnight-upgrade-stage anb-stage" data-anb="stage">'
      + '<div class="xnight-upgrade-backdrop"><div class="xnight-backdrop-halo"></div></div>'
      + '<span class="anb-star">★ красивый</span>'
      + '<div class="anb-number" data-anb="number"></div>'
      + '<div class="anb-caption" data-anb="caption"></div></div>'
      + '<div class="xnight-upgrade-title" data-anb="title"></div>'
      + '<div class="xnight-upgrade-sub" data-anb="sub"></div>'
      + '<div class="xnight-purchase-rows" data-anb="rows" style="text-align:left"></div>'
      + '<div class="xnight-purchase-error" data-anb="error"></div>'
      + '<div class="xnight-purchase-actions"><button type="button" class="xnight-btn-ghost" data-anb="ghost">Отмена</button>'
      + '<button type="button" class="xnight-btn-primary" data-anb="primary"></button></div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (e) { if (e.target === el) closeBuy(); });
    el.querySelector('[data-anb="close"]').onclick = closeBuy;
    return el;
  }

  var buyState = null;
  var q = function (sel) { return document.querySelector('#anonBuyModal [data-anb="' + sel + '"]'); };

  function row(label, value, accent) {
    return '<div class="xnight-purchase-row"><span>' + label + '</span><strong' + (accent ? ' class="accent"' : '') + '>' + value + '</strong></div>';
  }

  /** "+888 •••• ••••" as digit slots; `digits` fills them, otherwise they flicker. */
  function numberMarkup(digits) {
    var body = (digits || '888xxxxxxxx').slice(3);
    var html = '<span class="plus">+888</span><span class="gap"></span>';
    for (var i = 0; i < body.length; i += 1) {
      if (i === 4) html += '<span class="gap"></span>';
      html += '<span class="anb-slot is-idle"><span class="anb-col"><span>' + (digits ? body[i] : rdDigit()) + '</span></span></span>';
    }
    return html;
  }

  function rdDigit() { return String(Math.floor(Math.random() * 10)); }

  function startFlicker() {
    stopFlicker();
    buyState.flicker = setInterval(function () {
      document.querySelectorAll('#anonBuyModal .anb-slot.is-idle .anb-col span').forEach(function (s) {
        if (Math.random() < 0.55) s.textContent = rdDigit();
      });
    }, 110);
  }
  function stopFlicker() {
    if (buyState && buyState.flicker) clearInterval(buyState.flicker);
  }

  /** Spins every slot through random digits and lands them left to right. */
  function spinTo(digits) {
    return new Promise(function (resolve) {
      var body = digits.slice(3);
      var slots = document.querySelectorAll('#anonBuyModal .anb-slot');
      var lastDelay = 0;
      slots.forEach(function (slot, i) {
        var col = slot.querySelector('.anb-col');
        var cells = '';
        for (var k = 0; k < DIGIT_ROWS; k += 1) cells += '<span>' + rdDigit() + '</span>';
        cells += '<span>' + body[i] + '</span>';
        col.innerHTML = cells;
        col.style.transition = 'none';
        col.style.transform = 'translateY(0)';
        slot.classList.remove('is-idle');
        void col.offsetHeight;
        var h = slot.getBoundingClientRect().height;
        var dur = 1.1 + i * 0.16;
        lastDelay = Math.max(lastDelay, dur);
        col.style.transition = 'transform ' + dur + 's cubic-bezier(.12,.72,.18,1)';
        col.style.transform = 'translateY(' + (-DIGIT_ROWS * h) + 'px)';
        setTimeout(function () { slot.classList.add('is-land'); }, dur * 1000);
      });
      setTimeout(resolve, lastDelay * 1000 + 250);
    });
  }

  function openBuy() {
    var s = storeState;
    if (!s) return;
    var me = typeof window.getFreshActiveUser === 'function' ? window.getFreshActiveUser() : null;
    var balance = me ? Number(me.points || 0) : 0;
    var el = buildBuyModal();
    buyState = { busy: false, flicker: null, result: null };

    var stage = q('stage');
    stage.classList.remove('is-pretty', 'revealed-stage');
    stage.classList.add('previewing-stage');
    q('number').innerHTML = numberMarkup(null);
    q('caption').textContent = 'Номер выберется случайно';
    q('title').textContent = 'Анонимный номер +888';
    q('sub').textContent = 'Номер появится в профиле. С шансом ' + (Math.round(s.prettyChance * 1000) / 10)
      + '% выпадет красивый — вроде +888 8888 8888 или +888 1234 5678.';
    var enough = balance >= s.price;
    q('rows').innerHTML = row('Стоимость', fmt(s.price) + ' Larpton', true)
      + (s.prettyPrice > 0 ? row('Если выпадет красивый', '+' + fmt(s.prettyPrice) + ' Larpton') : '')
      + row('Ваш баланс', fmt(balance) + ' Larpton')
      + (s.stock >= 0 ? row('Осталось номеров', fmt(s.stock)) : '')
      + row('Останется', enough ? fmt(balance - s.price) + ' Larpton' : '—');
    var err = q('error');
    err.textContent = enough ? '' : 'Недостаточно Larpton';
    err.style.display = enough ? 'none' : 'block';
    var primary = q('primary');
    primary.style.display = '';
    primary.disabled = !enough;
    primary.textContent = 'Купить за ' + fmt(s.price);
    primary.onclick = confirmBuy;
    var ghost = q('ghost');
    ghost.textContent = 'Отмена';
    ghost.onclick = closeBuy;

    el.style.display = 'flex';
    requestAnimationFrame(function () { el.classList.add('visible'); });
    startFlicker();
  }

  function applyUser(user) {
    if (!user) return;
    try {
      if (typeof window.setActiveSession === 'function') window.setActiveSession(user);
      if (typeof window.getUsers === 'function' && typeof window.saveUsers === 'function') {
        var list = window.getUsers();
        var i = list.findIndex(function (u) { return String(u.login || '').toLowerCase() === String(user.login || '').toLowerCase(); });
        if (i !== -1) { list[i] = user; window.saveUsers(list); }
      }
      if (typeof window.updateUserPointsDisplay === 'function') window.updateUserPointsDisplay();
      if (typeof window.renderProfileView === 'function') window.renderProfileView();
    } catch (e) { /* the next sync catches up */ }
  }

  function confirmBuy() {
    if (!buyState || buyState.busy) return;
    buyState.busy = true;
    var primary = q('primary');
    primary.disabled = true;
    primary.textContent = 'Покупка…';
    q('error').style.display = 'none';

    api('/numbers/buy', {}).then(function (d) {
      stopFlicker();
      var n = d.number;
      buyState.result = n;
      var stage = q('stage');
      stage.classList.remove('previewing-stage');
      stage.classList.add('spinning-stage');
      q('caption').textContent = 'Подбираем номер…';
      q('number').innerHTML = numberMarkup(n.number).replace(/is-idle/g, '');
      applyUser(d.user);
      storeState = d.store;
      return spinTo(n.number).then(function () { reveal(n, d.user); });
    }).catch(function (e) {
      buyState.busy = false;
      primary.disabled = false;
      primary.textContent = 'Повторить';
      var err = q('error');
      err.textContent = e.message;
      err.style.display = 'block';
    });
  }

  function reveal(n, user) {
    var stage = q('stage');
    stage.classList.remove('spinning-stage');
    stage.classList.add('revealed-stage');
    if (n.pretty) stage.classList.add('is-pretty');
    q('caption').textContent = n.pretty ? 'Красивый номер!' : 'Анонимный номер';
    q('title').textContent = n.display;
    q('sub').textContent = n.pretty ? 'Повезло — красивый номер. Он уже в вашем профиле.' : 'Номер уже в вашем профиле.';
    q('rows').innerHTML = row('Владелец', esc((user && (user.name || user.login)) || ''))
      + row('Номер', esc(n.display))
      + row('Площадка', esc(n.market))
      + row('Цена', fmt(n.price) + ' Larpton', true)
      + row('Дата', esc(dateStr(n.acquiredAt)))
      + (storeState && storeState.stock >= 0 ? row('Осталось номеров', fmt(storeState.stock)) : '');
    var primary = q('primary');
    primary.disabled = false;
    primary.textContent = 'Скопировать ссылку';
    primary.onclick = function () { copy(location.origin + '/app#number-' + n.number, 'Ссылка на ' + n.display + ' скопирована!'); };
    q('ghost').textContent = 'Понятно';
    if (window.XNightConfetti) window.XNightConfetti.celebrate(stage, n.pretty ? 260 : 160);
    buyState.busy = false;
    renderStore();
  }

  function closeBuy() {
    var el = document.getElementById('anonBuyModal');
    if (!el) return;
    if (buyState && buyState.busy && !buyState.result) return;
    stopFlicker();
    el.classList.remove('visible');
    setTimeout(function () { el.style.display = ''; }, 220);
    buyState = null;
  }

  function buy() { openBuy(); }

  // Re-render the store whenever the shop is (re)drawn.
  function hookShop() {
    var orig = window.renderShopItems;
    if (typeof orig !== 'function' || orig.__anonNumbers) return false;
    var wrapped = function () {
      var r = orig.apply(this, arguments);
      renderStore();
      return r;
    };
    wrapped.__anonNumbers = true;
    window.renderShopItems = wrapped;
    return true;
  }

  // -------------------------------------------------------------------------
  // Gifts bought on the market
  // -------------------------------------------------------------------------
  function giftProvenance(rec) {
    if (!rec || !rec.marketPrice) return '';
    var where = (storeState && storeState.marketName) || 'XNight';
    return 'Куплен на маркете ' + where + ' за ' + fmt(rec.marketPrice) + ' Larpton'
      + (rec.marketPurchasedAt ? ' · ' + dateStr(rec.marketPurchasedAt) : '')
      + (rec.marketSellerLogin ? ' · у @' + String(rec.marketSellerLogin).replace('@', '') : '');
  }

  window.AnonNumbers = {
    html: numbersHtml,
    open: open,
    close: close,
    renderStore: renderStore,
    buy: openBuy,
    giftProvenance: giftProvenance,
  };

  if (!hookShop()) {
    var tries = 0;
    var t = setInterval(function () { if (hookShop() || ++tries > 40) clearInterval(t); }, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', openFromHash);
  else openFromHash();
  window.addEventListener('hashchange', openFromHash);
})();
