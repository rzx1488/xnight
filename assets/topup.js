/**
 * Balance top-up by request (server: routes/topup.js).
 *   - users: the header balance chip opens «Пополнить nights» — packages or a
 *     custom amount, a request with a code, payment instructions, history;
 *   - admins: Admin → «Пополнения» to credit or reject requests.
 */
(function () {
  'use strict';

  var esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n) { return new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0)); };
  var when = function (ts) { return ts ? new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };
  var STATUS = { pending: 'ждёт проверки', paid: 'зачислено', rejected: 'отклонено', cancelled: 'отменено' };
  var PACKS = [100, 500, 1000, 5000, 10000];
  var msg = function (t, e) { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(t, e); };

  async function api(method, url, body) {
    var res = await fetch(url, { method: method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    var d = {};
    try { d = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
    return d;
  }

  // ------------------------------------------------------------- user
  var box = null;
  var info = null;
  var chosen = 500;
  var method = 'transfer';
  var methodById = function (id) { return ((info && info.methods) || []).find(function (m) { return m.id === id; }) || null; };

  function build() {
    if (box) return box;
    box = document.createElement('div');
    box.id = 'xnTopupModal';
    box.className = 'modal-overlay';
    box.style.cssText = 'display:none;z-index:1000000;align-items:center;justify-content:center;';
    box.innerHTML = '<div class="modal-card xn-topup" style="max-width:440px;width:94%;max-height:88vh;overflow-y:auto;padding:22px;">'
      + '<button class="modal-close" type="button" data-t="close">&times;</button>'
      + '<h2 class="xn-topup-title">Пополнить nights</h2>'
      + '<div class="xn-topup-balance">Баланс: <b data-t="balance">—</b> nights</div>'
      + '<div data-t="body"></div></div>';
    document.body.appendChild(box);
    var close = function () { box.classList.remove('show'); setTimeout(function () { box.style.display = 'none'; }, 200); };
    box.querySelector('[data-t="close"]').onclick = close;
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    return box;
  }
  var q = function (k) { return box.querySelector('[data-t="' + k + '"]'); };

  function price(n) { return info ? Math.ceil(n / info.rate) : 0; }

  function renderForm() {
    var body = q('body');
    var packs = PACKS.filter(function (n) { return n >= info.min && n <= info.max; });
    var methods = info.methods || [];
    body.innerHTML = (methods.length ? '<div class="xn-topup-h" style="margin-top:0">Способ оплаты</div><div class="xn-topup-methods">' + methods.map(function (m) {
      return '<button type="button" class="xn-topup-method' + (m.id === method ? ' is-on' : '') + '" data-m="' + esc(m.id) + '"' + (m.soon ? ' disabled aria-disabled="true"' : '') + '><b>' + esc(m.title) + '</b>' + (m.soon ? '<small>в разработке</small>' : '') + '</button>';
    }).join('') + '</div>' : '')
      + '<div class="xn-topup-packs">' + packs.map(function (n) {
      return '<button type="button" class="xn-topup-pack' + (n === chosen ? ' is-on' : '') + '" data-n="' + n + '"><b>' + fmt(n) + '</b><small>' + fmt(price(n)) + ' ₽</small></button>';
    }).join('') + '</div>'
      + '<label class="xn-topup-custom"><span>Своя сумма, nights</span><input class="input" type="number" inputmode="numeric" min="' + info.min + '" max="' + info.max + '" step="1" data-t="amount" value="' + chosen + '"></label>'
      + '<div class="xn-topup-total">К оплате: <b data-t="total">' + fmt(price(chosen)) + ' ₽</b></div>'
      + '<button type="button" class="submit-button" data-t="create" style="width:100%;margin:6px 0 0">Создать заявку</button>'
      + historyHtml();
    body.querySelectorAll('.xn-topup-pack').forEach(function (b) {
      b.onclick = function () { chosen = Number(b.dataset.n); renderForm(); };
    });
    body.querySelectorAll('.xn-topup-method:not([disabled])').forEach(function (b) {
      b.onclick = function () { method = b.dataset.m; renderForm(); };
    });
    var amount = q('amount');
    amount.oninput = function () {
      var n = Math.floor(Number(amount.value) || 0);
      chosen = n;
      q('total').textContent = n ? fmt(price(n)) + ' ₽' : '—';
      body.querySelectorAll('.xn-topup-pack').forEach(function (b) { b.classList.toggle('is-on', Number(b.dataset.n) === n); });
    };
    q('create').onclick = create;
    bindHistory();
  }

  function historyHtml() {
    var list = (info && info.requests) || [];
    if (!list.length) return '';
    return '<div class="xn-topup-h">Мои заявки</div>' + list.map(function (t) {
      return '<div class="xn-topup-row is-' + esc(t.status) + '"><div><b>' + esc(t.code) + ' · ' + fmt(t.nights) + ' nights</b><small>' + fmt(t.priceRub) + ' ₽ · ' + esc(t.methodTitle || '') + ' · ' + esc(when(t.createdAt)) + (t.note ? ' · ' + esc(t.note) : '') + '</small></div>'
        + '<span>' + esc(STATUS[t.status] || t.status) + (t.status === 'pending' ? ' <button type="button" class="xn-topup-cancel" data-id="' + esc(t.id) + '">отменить</button>' : '') + '</span></div>';
    }).join('');
  }

  function bindHistory() {
    box.querySelectorAll('.xn-topup-cancel').forEach(function (b) {
      b.onclick = async function () {
        try { await api('POST', '/api/topup/cancel', { id: b.dataset.id }); await load(); } catch (e) { msg(e.message, true); }
      };
    });
  }

  function renderCreated(t) {
    var body = q('body');
    var tg = info.telegram || '';
    var m = methodById(t.method);
    var text = (m && m.instructions) || '';
    var instr = text
      ? esc(text).replace(/\n/g, '<br>')
      : (tg ? 'Нажмите «Оплатить через Telegram» — откроется чат с <b>@' + esc(tg) + '</b>, там подскажут, как оплатить.'
            : 'Реквизиты для оплаты пока не указаны. Напишите в поддержку — мы пришлём их и зачислим nights.');
    var tgText = 'Здравствуйте! Хочу пополнить XNight: заявка ' + t.code + ', ' + t.nights + ' nights, ' + t.priceRub + ' ₽, способ: ' + (t.methodTitle || '') + '.';
    var tgUrl = tg ? 'https://t.me/' + encodeURIComponent(tg) + '?text=' + encodeURIComponent(tgText) : '';
    body.innerHTML = '<div class="xn-topup-code"><small>Номер заявки</small><b>' + esc(t.code) + '</b></div>'
      + '<div class="xn-topup-total">К оплате: <b>' + fmt(t.priceRub) + ' ₽</b> за ' + fmt(t.nights) + ' nights · ' + esc(t.methodTitle || '') + '</div>'
      + '<div class="xn-topup-instr">' + instr + '</div>'
      + '<div class="xn-topup-note">Обязательно укажите номер <b>' + esc(t.code) + '</b> (в Telegram он уже вписан в сообщение). После проверки nights зачислятся, а вам придёт сообщение от @support.</div>'
      + (tgUrl ? '<a class="submit-button xn-topup-tg" href="' + esc(tgUrl) + '" target="_blank" rel="noopener noreferrer">'
        + '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3 18.6 19.8c-.2 1.1-.9 1.4-1.8.9l-5-3.7-2.4 2.3c-.3.3-.5.5-1 .5l.4-5.1 9.3-8.4c.4-.4-.1-.6-.6-.2L6 13.4 1.1 11.9c-1.1-.3-1.1-1.1.2-1.6L20.6 2.9c.9-.3 1.7.2 1.3 1.4z"/></svg>'
        + 'Оплатить через Telegram</a>' : '')
      + '<div style="display:flex;gap:10px;margin-top:12px">'
      + '<button type="button" class="profile-edit-btn" style="flex:1;padding:11px" data-t="copy">Скопировать номер</button>'
      + '<button type="button" class="submit-button" style="flex:1;margin:0" data-t="back">Готово</button></div>';
    q('copy').onclick = function () {
      try { navigator.clipboard.writeText(t.code); msg('Номер ' + t.code + ' скопирован'); } catch (e) { /* ignore */ }
    };
    q('back').onclick = function () { load(); };
  }

  async function create() {
    var n = Math.floor(Number(q('amount').value) || 0);
    if (n < info.min || n > info.max) { msg('Сумма: от ' + fmt(info.min) + ' до ' + fmt(info.max) + ' nights', true); return; }
    var btn = q('create');
    btn.disabled = true;
    try {
      var d = await api('POST', '/api/topup/request', { nights: n, method: method });
      if (d.telegram) info.telegram = d.telegram;
      renderCreated(d.request);
    } catch (e) {
      msg(e.message, true);
      btn.disabled = false;
    }
  }

  async function load() {
    try { info = await api('GET', '/api/topup'); } catch (e) { msg(e.message, true); return; }
    q('balance').textContent = fmt(info.balance);
    if (chosen < info.min) chosen = info.min;
    renderForm();
  }

  async function open() {
    build();
    box.style.display = 'flex';
    requestAnimationFrame(function () { box.classList.add('show'); });
    q('body').innerHTML = '<div class="adm-empty">Загрузка…</div>';
    await load();
  }

  window.XNightTopup = { open: open };

  // The header balance chip opens the top-up window.
  function hookChip() {
    var chip = document.getElementById('headerBalanceChip');
    if (!chip) return false;
    chip.setAttribute('onclick', 'XNightTopup.open()');
    chip.title = 'Пополнить nights';
    return true;
  }

  // ------------------------------------------------------------- admin
  var ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/><circle cx="12" cy="12" r="10"/></svg>';
  var adm = { filter: 'pending' };

  function admInject() {
    document.querySelectorAll('[id="adminTabUsersBtn"]').forEach(function (usersBtn) {
      var bar = usersBtn.parentElement;
      if (!bar || bar.querySelector('[id="adminTabTopupsBtn"]')) return;
      var btn = usersBtn.cloneNode(false);
      btn.id = 'adminTabTopupsBtn';
      btn.classList.remove('active', 'is-active');
      btn.removeAttribute('onclick');
      btn.removeAttribute('data-adm-decorated');
      btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px">' + ICON + 'Пополнения<b class="sup-badge" data-tp="badge" style="display:none"></b></span>';
      btn.addEventListener('click', function () { window.switchAdminTab('topups'); });
      var after = bar.querySelector('[id="adminTabSupportBtn"]') || usersBtn;
      after.insertAdjacentElement('afterend', btn);
    });
    var usersPane = document.getElementById('adminPaneUsers');
    if (usersPane && !document.getElementById('adminPaneTopups')) {
      var p = document.createElement('div');
      p.id = 'adminPaneTopups';
      p.className = 'adm-pane';
      p.style.display = 'none';
      p.innerHTML = '<div class="adm-filter tp-filter">'
        + '<button type="button" data-f="pending" class="is-on">Ждут проверки</button><button type="button" data-f="paid">Зачислены</button>'
        + '<button type="button" data-f="rejected">Отклонены</button><button type="button" data-f="">Все</button></div>'
        + '<div data-tp="list"><div class="adm-empty">Загрузка…</div></div>';
      p.querySelector('.tp-filter').addEventListener('click', function (e) {
        var b = e.target.closest('[data-f]');
        if (!b) return;
        adm.filter = b.dataset.f;
        p.querySelectorAll('.tp-filter [data-f]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        admLoad();
      });
      usersPane.insertAdjacentElement('afterend', p);
    }
  }

  function setBadge(n) {
    document.querySelectorAll('#adminTabTopupsBtn [data-tp="badge"]').forEach(function (b) {
      b.textContent = n > 99 ? '99+' : String(n);
      b.style.display = n > 0 ? 'inline-flex' : 'none';
    });
  }

  async function admLoad() {
    var list = document.querySelector('#adminPaneTopups [data-tp="list"]');
    var d;
    try { d = await api('GET', '/api/admin/topups' + (adm.filter ? '?status=' + adm.filter : '')); }
    catch (e) { if (list) list.innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; return; }
    setBadge(d.pending || 0);
    if (!list) return;
    list.innerHTML = (d.requests || []).length ? d.requests.map(function (t) {
      return '<div class="adm-login-row tp-row"><div><b>' + esc(t.code) + ' · ' + fmt(t.nights) + ' nights · ' + fmt(t.priceRub) + ' ₽ · ' + esc(t.methodTitle || '') + '</b>'
        + '<small>' + esc(t.name) + ' @' + esc(t.login) + ' · ' + esc(when(t.createdAt)) + (t.decidedBy ? ' · ' + esc(STATUS[t.status] || t.status) + ' @' + esc(t.decidedBy) : '') + (t.note ? ' · ' + esc(t.note) : '') + '</small></div>'
        + (t.status === 'pending'
          ? '<span class="tp-actions"><button type="button" class="adm-act is-good" data-a="approve" data-id="' + esc(t.id) + '">Зачислить</button><button type="button" class="adm-act is-warn" data-a="reject" data-id="' + esc(t.id) + '">Отклонить</button></span>'
          : '<span>' + esc(STATUS[t.status] || t.status) + '</span>')
        + '</div>';
    }).join('') : '<div class="adm-empty">Заявок нет</div>';
    list.querySelectorAll('[data-a]').forEach(function (b) {
      b.onclick = async function () {
        var body = { id: b.dataset.id };
        if (b.dataset.a === 'reject') {
          var note = prompt('Причина отказа (увидит пользователь), можно оставить пустым:') ;
          if (note === null) return;
          body.note = note;
        } else if (!confirm('Зачислить nights по этой заявке? Убедитесь, что оплата пришла.')) {
          return;
        }
        b.disabled = true;
        try { await api('POST', '/api/admin/topups/' + b.dataset.a, body); msg(b.dataset.a === 'approve' ? 'Зачислено' : 'Отклонено'); }
        catch (e) { msg(e.message, true); }
        admLoad();
      };
    });
  }

  function admShow(active) {
    document.querySelectorAll('[id="adminTabTopupsBtn"]').forEach(function (b) {
      b.classList.toggle('is-active', active);
      b.style.borderBottomColor = active ? 'var(--text-main)' : 'transparent';
      b.style.color = active ? 'var(--text-main)' : 'var(--text-muted)';
    });
    var p = document.getElementById('adminPaneTopups');
    if (p) p.style.display = active ? 'block' : 'none';
    if (active) admLoad();
  }

  function admHook() {
    var original = window.switchAdminTab;
    if (typeof original !== 'function') return false;
    if (original.__xnightTopups) return true;
    var wrapped = function (tab) {
      admInject();
      var r = original.apply(this, arguments);
      admShow(tab === 'topups');
      return r;
    };
    wrapped.__xnightTopups = true;
    Object.keys(original).forEach(function (k) { wrapped[k] = original[k]; });
    window.switchAdminTab = wrapped;
    admInject();
    api('GET', '/api/admin/topups?status=pending').then(function (d) { setBadge(d.pending || 0); }).catch(function () {});
    return true;
  }

  function init() {
    if (!hookChip()) {
      var n = 0;
      var t = setInterval(function () { if (hookChip() || ++n > 40) clearInterval(t); }, 250);
    }
    var me = null;
    try { me = typeof window.getActiveSession === 'function' ? window.getActiveSession() : null; } catch (e) { /* ignore */ }
    if (me && me.isAdmin && !admHook()) {
      var k = 0;
      var t2 = setInterval(function () { if (admHook() || ++k > 60) clearInterval(t2); }, 250);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
