/**
 * Plain username -> NFT username, in the same dialog style as buying a +888
 * number: confirm (letters flicker) -> the letters spin and land on the handle
 * -> the NFT card with confetti. Server: GET/POST /api/username-market/mint.
 */
(function () {
  'use strict';

  var ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789_';
  var ROWS = 20;
  var state = { price: 0, aliases: [], balance: 0 };
  var dlg = null;

  var esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n) { return new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0)); };
  var rnd = function () { return ALPHABET[Math.floor(Math.random() * ALPHABET.length)]; };
  var notify = function (t, e) { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(t, e); };

  async function api(method, body) {
    var res = await fetch('/api/username-market/mint', {
      method: method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    var d = {};
    try { d = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
    return d;
  }

  // ---------------------------------------------------------------- card
  async function refresh() {
    var select = document.getElementById('xnMintSelect');
    var btn = document.getElementById('xnMintOpenBtn');
    var card = document.getElementById('xnMintCard');
    if (!select || !card) return;
    try {
      var d = await api('GET');
      state.price = d.price;
      state.aliases = Array.isArray(d.aliases) ? d.aliases : [];
      state.balance = d.balance;
    } catch (e) { return; }
    select.innerHTML = state.aliases.length
      ? state.aliases.map(function (a) { return '<option value="' + esc(a) + '">@' + esc(a) + '</option>'; }).join('')
      : '<option value="">Нет обычных юзернеймов</option>';
    select.disabled = !state.aliases.length;
    if (btn) {
      btn.disabled = !state.aliases.length;
      btn.textContent = 'Преобразовать за ' + fmt(state.price);
    }
  }

  // -------------------------------------------------------------- dialog
  function build() {
    if (dlg) return dlg;
    dlg = document.createElement('div');
    dlg.id = 'xnMintModal';
    dlg.className = 'xnight-modal-overlay';
    dlg.innerHTML = '<div class="xnight-modal-card" role="dialog" aria-modal="true" aria-label="NFT-юзернейм">'
      + '<button class="xnight-modal-close" type="button" aria-label="Закрыть" data-m="close">'
      + '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'
      + '<div class="xnight-upgrade-stage anb-stage xn-mint-stage" data-m="stage">'
      + '<div class="xnight-upgrade-backdrop"><div class="xnight-backdrop-halo"></div></div>'
      + '<span class="anb-star">NFT</span>'
      + '<div class="anb-number" data-m="name"></div>'
      + '<div class="anb-caption" data-m="caption"></div></div>'
      + '<div class="xnight-upgrade-title" data-m="title"></div>'
      + '<div class="xnight-upgrade-sub" data-m="sub"></div>'
      + '<div class="xnight-purchase-rows" data-m="rows" style="text-align:left"></div>'
      + '<div class="xnight-purchase-error" data-m="error"></div>'
      + '<div class="xnight-purchase-actions"><button type="button" class="xnight-btn-ghost" data-m="ghost">Отмена</button>'
      + '<button type="button" class="xnight-btn-primary" data-m="primary"></button></div></div>';
    document.body.appendChild(dlg);
    dlg.addEventListener('click', function (e) { if (e.target === dlg) close(); });
    q('close').onclick = close;
    return dlg;
  }
  var q = function (k) { return dlg.querySelector('[data-m="' + k + '"]'); };
  var row = function (label, value, accent) {
    return '<div class="xnight-purchase-row"><span>' + label + '</span><strong' + (accent ? ' class="accent"' : '') + '>' + value + '</strong></div>';
  };

  function slots(name, idle) {
    var html = '<span class="plus">@</span>';
    for (var i = 0; i < name.length; i += 1) {
      html += '<span class="anb-slot' + (idle ? ' is-idle' : '') + '"><span class="anb-col"><span>' + esc(idle ? rnd() : name[i]) + '</span></span></span>';
    }
    return html;
  }

  var flicker = null;
  function startFlicker() {
    stopFlicker();
    flicker = setInterval(function () {
      dlg.querySelectorAll('.anb-slot.is-idle .anb-col span').forEach(function (s) {
        if (Math.random() < 0.55) s.textContent = rnd();
      });
    }, 110);
  }
  function stopFlicker() { if (flicker) clearInterval(flicker); flicker = null; }

  function spinTo(name) {
    return new Promise(function (resolve) {
      var list = dlg.querySelectorAll('.anb-slot');
      var last = 0;
      list.forEach(function (slot, i) {
        var col = slot.querySelector('.anb-col');
        var cells = '';
        for (var k = 0; k < ROWS; k += 1) cells += '<span>' + rnd() + '</span>';
        cells += '<span>' + esc(name[i]) + '</span>';
        col.innerHTML = cells;
        col.style.transition = 'none';
        col.style.transform = 'translateY(0)';
        slot.classList.remove('is-idle');
        void col.offsetHeight;
        var h = slot.getBoundingClientRect().height;
        var dur = 0.9 + i * 0.12;
        last = Math.max(last, dur);
        col.style.transition = 'transform ' + dur + 's cubic-bezier(.12,.72,.18,1)';
        col.style.transform = 'translateY(' + (-ROWS * h) + 'px)';
        setTimeout(function () { slot.classList.add('is-land'); }, dur * 1000);
      });
      setTimeout(resolve, last * 1000 + 250);
    });
  }

  var busy = false;
  var done = null;

  async function open(handle) {
    await refresh();
    var select = document.getElementById('xnMintSelect');
    var name = String(handle || (select && select.value) || '').toLowerCase().replace(/^@+/, '');
    if (!name) { notify('Выберите юзернейм', true); return; }
    build();
    busy = false; done = null;
    var stage = q('stage');
    stage.classList.remove('revealed-stage', 'is-pretty');
    stage.classList.add('previewing-stage');
    q('name').innerHTML = slots(name, true);
    q('caption').textContent = 'Обычный юзернейм';
    q('title').textContent = 'NFT-юзернейм @' + name;
    q('sub').textContent = 'Юзернейм станет коллекционным NFT: его можно будет продать на маркете. Основной логин не меняется.';
    var enough = state.balance >= state.price;
    q('rows').innerHTML = row('Стоимость', fmt(state.price) + ' nights', true)
      + row('Ваш баланс', fmt(state.balance) + ' nights')
      + row('Останется', enough ? fmt(state.balance - state.price) + ' nights' : '—');
    var err = q('error');
    err.textContent = enough ? '' : 'Недостаточно nights';
    err.style.display = enough ? 'none' : 'block';
    var primary = q('primary');
    primary.disabled = !enough;
    primary.textContent = 'Преобразовать за ' + fmt(state.price);
    primary.onclick = function () { confirm(name); };
    var ghost = q('ghost');
    ghost.textContent = 'Отмена';
    ghost.onclick = close;
    dlg.style.display = 'flex';
    requestAnimationFrame(function () { dlg.classList.add('visible'); });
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
    } catch (e) { /* the next sync catches up */ }
  }

  async function confirm(name) {
    if (busy) return;
    busy = true;
    var primary = q('primary');
    primary.disabled = true;
    primary.textContent = 'Преобразуем…';
    q('error').style.display = 'none';
    try {
      var d = await api('POST', { handle: name });
      stopFlicker();
      done = d.nft;
      var stage = q('stage');
      stage.classList.remove('previewing-stage');
      stage.classList.add('spinning-stage');
      q('caption').textContent = 'Создаём NFT…';
      applyUser(d.user);
      await spinTo(name);
      reveal(d.nft, d.user);
    } catch (e) {
      busy = false;
      primary.disabled = false;
      primary.textContent = 'Повторить';
      var err = q('error');
      err.textContent = e.message;
      err.style.display = 'block';
    }
  }

  function reveal(nft, user) {
    var stage = q('stage');
    stage.classList.remove('spinning-stage');
    stage.classList.add('revealed-stage', 'is-pretty');
    q('caption').textContent = 'NFT-юзернейм';
    q('title').textContent = '@' + nft.name;
    q('sub').textContent = 'Готово — теперь это NFT. Его можно выставить на маркет.';
    q('rows').innerHTML = row('Владелец', esc((user && (user.name || user.login)) || ''))
      + row('Юзернейм', '@' + esc(nft.name))
      + row('Тип', 'NFT Username', true)
      + row('Дата', esc(new Date(nft.mintedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })));
    var primary = q('primary');
    primary.disabled = false;
    primary.textContent = 'Выставить на маркет';
    primary.onclick = function () { close(true); sellNow(nft.name); };
    q('ghost').textContent = 'Готово';
    q('ghost').onclick = function () { close(true); };
    if (window.XNightConfetti) window.XNightConfetti.celebrate(stage, 200);
    busy = false;
  }

  function sellNow(name) {
    var type = document.getElementById('marketAssetType');
    if (type) { type.value = 'nft'; if (typeof window.marketAssetTypeChanged === 'function') window.marketAssetTypeChanged(); }
    setTimeout(function () {
      var asset = document.getElementById('marketAssetSelect');
      if (asset) asset.value = name;
      var price = document.getElementById('marketPriceInput');
      if (price) { price.scrollIntoView({ behavior: 'smooth', block: 'center' }); price.focus(); }
    }, 400);
  }

  function close(force) {
    if (!dlg) return;
    if (busy && !done && !force) return;
    stopFlicker();
    dlg.classList.remove('visible');
    setTimeout(function () { dlg.style.display = ''; }, 220);
    if (done) {
      refresh();
      if (typeof window.renderUsernameMarket === 'function') window.renderUsernameMarket();
    }
  }

  // Refresh the card whenever the market tab opens.
  function hookTab() {
    var orig = window.switchDockTab;
    if (typeof orig !== 'function' || orig.__xnMint) return false;
    var wrapped = function (tab) {
      var r = orig.apply(this, arguments);
      if (tab === 'market') refresh();
      return r;
    };
    wrapped.__xnMint = true;
    Object.keys(orig).forEach(function (k) { wrapped[k] = orig[k]; });
    window.switchDockTab = wrapped;
    return true;
  }

  window.XNightMint = { open: open, refresh: refresh };

  function init() {
    if (!hookTab()) {
      var tries = 0;
      var t = setInterval(function () { if (hookTab() || ++tries > 40) clearInterval(t); }, 250);
    }
    refresh();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
