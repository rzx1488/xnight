/**
 * Casino admin panel: overview and settings, withdrawal requests, player
 * balances and gifts, the prize catalogue and promo codes. The server checks
 * admin rights on every call; this page only renders what it returns.
 */
(function () {
  'use strict';

  var K = window.Casino;
  var $ = function (s) { return document.querySelector(s); };
  var fmt = K.fmt;
  var esc = K.esc;
  var GAME_NAME = { crash: 'Crash', mines: 'Mines', dice: 'Dice', plinko: 'Plinko', upgrade: 'Апгрейд', case: 'Кейс', slots: 'Слот' };
  var cases = [];

  function giftsLine(list) {
    if (!list || !list.length) return '';
    var first = esc(list[0].title || list[0].name);
    return list.length === 1 ? first : first + ' +' + (list.length - 1);
  }

  var prizes = [];
  var shopItems = [];

  function fail(err) { K.toast(err.message || 'Ошибка', 'l'); }

  function seg(id, cb) {
    var el = $('#' + id);
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      setSeg(id, b.dataset.v);
      cb(b.dataset.v);
    });
  }
  function setSeg(id, value) {
    $('#' + id).querySelectorAll('button').forEach(function (x) {
      x.setAttribute('aria-pressed', x.dataset.v === value);
    });
  }

  function betRow(h, withUser) {
    var gifts = h.gifts || (h.gift ? [h.gift] : []);
    var slot = h.game === 'slots';
    var won = gifts.length > 0 || (slot && h.paid > 0);
    var prize = slot && won ? fmt(h.paid) + ' nights в банк слота' + (h.details && h.details.bonus ? ' · бонус' : '')
      : won ? giftsLine(gifts) + ' · ' + fmt(h.paid || h.value) + ' nights' : '—';
    var stake = h.stake && h.stake.gifts ? giftsLine(h.stake.gifts) + ' · ' + fmt(h.bet)
      : slot ? fmt(h.bet) + (h.stake.slots === 'buy' ? ' · покупка бонуса' : h.stake.slots === 'ante' ? ' · двойной шанс' : '')
      : h.stake && h.stake.caseName ? esc(h.stake.caseName) + (h.stake.free ? ' · промо' : ' · ' + fmt(h.bet)) : fmt(h.bet);
    return '<tr>' + (withUser ? '<td>@' + esc(h.login) + '</td>' : '')
      + '<td><b>' + (GAME_NAME[h.game] || h.game) + '</b></td><td class="m">' + stake + '</td>'
      + '<td class="m">×' + Number(h.mult).toFixed(2) + '</td>'
      + '<td class="' + (won ? 'w' : 'l') + '">' + prize + '</td>'
      + '<td class="muted">' + K.timeAgo(h.at) + '</td></tr>';
  }

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------
  var TABS = ['overview', 'withdrawals', 'users', 'valuation', 'dupes', 'shop', 'prizes', 'cases', 'promo'];
  var MOVE_LABEL = { deposit: 'Внесение из xnight', stake: 'Ставка сожжена', stake_returned: 'Ставка возвращена', payout: 'Выигрыш казино',
    mint: 'Новый экземпляр', withdraw_request: 'Заявка на вывод', withdraw: 'Вывод в xnight', withdraw_rejected: 'Вывод отклонён',
    freeze: 'Заморозка', unfreeze: 'Разморозка', admin_remove: 'Удалён админом', reprice: 'Смена цены' };
  var loaders = {};

  function show(tab) {
    if (TABS.indexOf(tab) === -1) tab = 'overview';
    document.querySelectorAll('nav.side button').forEach(function (b) {
      b.setAttribute('aria-current', b.dataset.tab === tab);
    });
    document.querySelectorAll('[data-panel]').forEach(function (p) {
      p.hidden = p.dataset.panel !== tab || (p.id && p.id.indexOf('u-') === 0 && !currentUser);
    });
    try { history.replaceState(null, '', '#' + tab); } catch (e) { /* ignore */ }
    if (loaders[tab]) loaders[tab]();
  }
  document.querySelectorAll('nav.side button').forEach(function (b) {
    b.onclick = function () { show(b.dataset.tab); };
  });
  window.addEventListener('hashchange', function () { show(location.hash.slice(1)); });

  function setPending(n) {
    $('#pendingCount').textContent = n;
    $('#pendingCount').hidden = !n;
  }

  // -------------------------------------------------------------------------
  // Overview
  // -------------------------------------------------------------------------
  loaders.overview = function () {
    return K.api('/casino/admin/overview').then(function (d) {
      var t = d.totals;
      var rtp = t.wagered ? ((t.returned / t.wagered) * 100).toFixed(2) + '%' : '—';
      var stat = function (label, value) {
        return '<div class="stat"><span>' + label + '</span><b>' + value + '</b></div>';
      };
      $('#ov-stats').innerHTML = stat('Ставок', fmt(t.bets)) + stat('Поставлено', fmt(t.wagered) + ' nights')
        + stat('Выплачено', fmt(t.returned) + ' nights') + stat('Доход казино', fmt(t.wagered - t.returned) + ' nights')
        + stat('Фактический RTP', rtp) + stat('Заявок ждут', fmt(d.pending));
      $('#set-min').value = d.settings.minBet;
      $('#set-max').value = d.settings.maxBet;
      $('#set-on').value = d.settings.enabled ? '1' : '0';
      $('#set-dep').value = d.settings.depositsEnabled === false ? '0' : '1';
      $('#set-maint').value = d.settings.maintenance ? '1' : '0';
      $('#set-maint-msg').value = d.settings.maintenanceMessage || '';
      $('#set-inst').value = d.settings.instantSelfWithdraw ? '1' : '0';
      ['crash', 'dice', 'plinko', 'mines', 'upgrade', 'slots'].forEach(function (g) {
        var v = d.settings.rtp && d.settings.rtp[g];
        $('#rtp-' + g).value = v ? Math.round(v * 1000) / 10 : '';
      });
      $('#set-minmines').value = d.settings.minMines || 7;
      $('#set-sell').value = d.settings.sellEnabled === false ? '0' : '1';
      $('#set-sellrate').value = Math.round((Number(d.settings.sellRate) || 0) * 100);
      $('#ov-recent').innerHTML = d.recent.length ? d.recent.map(function (h) { return betRow(h, true); }).join('')
        : '<tr><td colspan="6" class="empty">Ставок пока нет.</td></tr>';
      setPending(d.pending);
      // Owner-only: clear casino statistics.
      var host = document.getElementById('ov-stats');
      var old = document.getElementById('ov-reset-wrap');
      if (old) old.remove();
      if (d.isOwner && host) {
        var w = document.createElement('div');
        w.id = 'ov-reset-wrap';
        w.style.cssText = 'margin-top:14px';
        w.innerHTML = '<button type="button" id="ov-reset" style="background:rgba(239,68,68,.14);color:#f87171;border:1px solid rgba(239,68,68,.3);border-radius:12px;padding:10px 16px;font-weight:700;cursor:pointer">Очистить статистику казино</button>'
          + '<div style="font-size:12px;color:var(--muted,#8d8ba3);margin-top:6px">Обнулит рекорды выигрыша/проигрыша, тоталы и ленту. Балансы и подарки не трогаются.</div>';
        host.parentNode.insertBefore(w, host.nextSibling);
        document.getElementById('ov-reset').onclick = function () {
          if (!window.confirm('Очистить всю статистику казино? Это необратимо.')) return;
          this.disabled = true;
          K.api('/casino/admin/reset_stats', {}).then(function () { K.toast('Статистика очищена', 'w'); loaders.overview(); }).catch(fail);
        };
      }
    }).catch(fail);
  };

  $('#set-form').addEventListener('submit', function (e) {
    e.preventDefault();
    K.api('/casino/admin/settings', {
      minBet: $('#set-min').value,
      maxBet: $('#set-max').value,
      enabled: $('#set-on').value === '1',
      depositsEnabled: $('#set-dep').value === '1',
      maintenance: $('#set-maint').value === '1',
      maintenanceMessage: $('#set-maint-msg').value,
      instantSelfWithdraw: $('#set-inst').value === '1',
      rtp: ['crash', 'dice', 'plinko', 'mines', 'upgrade', 'slots'].reduce(function (o, g) { o[g] = $('#rtp-' + g).value; return o; }, {}),
      minMines: $('#set-minmines').value,
      sellEnabled: $('#set-sell').value === '1',
      sellRate: $('#set-sellrate').value,
    }).then(function () { K.toast('Настройки сохранены', 'w'); loaders.overview(); }).catch(fail);
  });

  // -------------------------------------------------------------------------
  // Withdrawals
  // -------------------------------------------------------------------------
  var wdFilter = 'pending';
  var STATUS = { pending: 'Новая', approved: 'Одобрена', rejected: 'Отклонена' };

  loaders.withdrawals = function () {
    return K.api('/casino/admin/withdrawals?status=' + wdFilter).then(function (d) {
      var tb = $('#wd-list');
      if (wdFilter === 'pending') setPending(d.withdrawals.length);
      if (!d.withdrawals.length) {
        tb.innerHTML = '<tr><td colspan="6" class="empty">Заявок нет.</td></tr>';
        return;
      }
      tb.innerHTML = d.withdrawals.map(function (w) {
        var action = w.status === 'pending'
          ? '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm ok" data-approve="' + esc(w.id) + '">Одобрить</button>'
            + '<button class="btn sm bad" data-reject="' + esc(w.id) + '">Отклонить</button></div>'
          : '<span class="status ' + w.status + '">' + STATUS[w.status] + '</span>'
            + '<div class="muted" style="font-size:12px">@' + esc(w.processedBy || '') + (w.reason ? ' · ' + esc(w.reason) : '') + '</div>';
        return '<tr><td><div class="cellgift"><img src="' + esc(w.gift.img) + '" alt="" width="36" height="36" style="object-fit:contain">'
          + '<div><b>' + esc(w.gift.title || w.gift.name) + '</b><div>' + K.typeBadge(w.gift.type) + '</div></div></div></td>'
          + '<td><button class="btn sm" data-open-user="' + esc(w.login) + '">@' + esc(w.login) + '</button></td>'
          + '<td><b>@' + esc(w.username) + '</b></td><td class="m">' + fmt(w.gift.price) + '</td>'
          + '<td class="muted">' + K.timeAgo(w.createdAt) + '</td><td>' + action + '</td></tr>';
      }).join('');
    }).catch(fail);
  };
  seg('wd-filter', function (v) { wdFilter = v; loaders.withdrawals(); });

  $('#wd-list').addEventListener('click', function (e) {
    var ap = e.target.closest('[data-approve]');
    var rj = e.target.closest('[data-reject]');
    var ou = e.target.closest('[data-open-user]');
    if (ap) {
      ap.disabled = true;
      K.api('/casino/admin/withdrawals/approve', { id: ap.dataset.approve }).then(function (d) {
        K.toast('Подарок отправлен @' + d.request.username, 'w');
        loaders.withdrawals();
      }).catch(function (err) { ap.disabled = false; fail(err); });
    } else if (rj) {
      var reason = prompt('Причина отклонения (игрок её увидит):', '');
      if (reason === null) return;
      rj.disabled = true;
      K.api('/casino/admin/withdrawals/reject', { id: rj.dataset.reject, reason: reason }).then(function () {
        K.toast('Заявка отклонена, подарок возвращён игроку');
        loaders.withdrawals();
      }).catch(function (err) { rj.disabled = false; fail(err); });
    } else if (ou) {
      openUser(ou.dataset.openUser);
    }
  });

  // -------------------------------------------------------------------------
  // Users
  // -------------------------------------------------------------------------
  var currentUser = null;
  var searchTimer;

  loaders.users = function () {
    var q = $('#u-q').value.trim();
    return K.api('/casino/admin/users?q=' + encodeURIComponent(q)).then(function (d) {
      $('#u-list').innerHTML = d.users.length ? d.users.map(function (u) {
        return '<tr><td><b>' + esc(u.name) + '</b> <span class="muted">@' + esc(u.login) + '</span>'
          + (u.isBanned ? ' <span class="status rejected">бан</span>' : '') + '</td>'
          + '<td class="m">' + fmt(u.points) + '</td><td class="m">' + fmt(u.gifts) + '</td>'
          + '<td class="m">' + fmt(u.bets) + '</td><td class="m">' + fmt(u.wagered) + '</td>'
          + '<td class="m">' + fmt(u.returned) + '</td>'
          + '<td><button class="btn sm" data-open-user="' + esc(u.login) + '">Открыть</button></td></tr>';
      }).join('') : '<tr><td colspan="7" class="empty">Никого не нашли.</td></tr>';
    }).catch(fail);
  };

  $('#u-q').addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loaders.users, 250);
  });
  $('#u-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-open-user]');
    if (b) openUser(b.dataset.openUser);
  });

  function openUser(login) {
    return K.api('/casino/admin/users/' + encodeURIComponent(login)).then(function (d) {
      currentUser = d.user;
      show('users');
      var u = d.user;
      $('#ud-title').textContent = u.name + ' · @' + u.login;
      $('#ud-sub').textContent = 'Баланс ' + fmt(u.points) + ' nights · поставил ' + fmt(u.wagered)
        + ' nights · выиграл ' + fmt(u.returned) + ' nights · ставок ' + fmt(u.bets);
      renderUserCasino(d.inventory);
      loadUserXnight(u.login);
      $('#ud-hist').innerHTML = d.history.length ? d.history.map(function (h) { return betRow(h, false); }).join('')
        : '<tr><td colspan="5" class="empty">Ставок нет.</td></tr>';
      $('#u-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(fail);
  }

  var STATUS_TXT = { owned: '', withdrawing: ' · в заявке на вывод', frozen: ' · заморожен' };

  function renderUserCasino(list) {
    $('#ud-inv').innerHTML = list.length ? list.map(function (g) {
      return '<div class="gcard' + (g.status !== 'owned' ? ' locked' : '') + '">' + K.giftArt(g)
        + '<div class="row"><span class="t">' + esc(K.giftTitle(g)) + '</span></div>'
        + '<div class="row">' + K.typeBadge(g.type) + '<span class="price">' + fmt(g.price) + ' nights</span></div>'
        + K.attrLine(g) + '<div class="muted" style="font-size:12px">' + esc(g.source || '') + ' · ' + K.timeAgo(g.wonAt) + (STATUS_TXT[g.status] || '') + '</div>'
        + '<div class="acts"><button class="btn sm" data-gfreeze="' + esc(g.uid) + '" data-frozen="' + (g.status === 'frozen') + '">'
        + (g.status === 'frozen' ? 'Разморозить' : 'Заморозить') + '</button><button class="btn sm bad" data-gremove="' + esc(g.uid) + '">Удалить</button></div></div>';
    }).join('') : '<p class="empty">Пусто.</p>';
  }

  function loadUserXnight(login) {
    $('#ud-xnight').innerHTML = '<p class="empty">Загрузка и оценка…</p>';
    K.api('/casino/admin/users/' + encodeURIComponent(login) + '/gifts').then(function (d) {
      $('#ud-xnight').innerHTML = d.profile.length ? d.profile.map(function (g) {
        var e = g.estimate;
        var why = g.valueSource === 'override' ? 'цена назначена вручную'
          : g.valueSource === 'stamp' ? 'закреплена при прошлом внесении'
            : e ? 'база ' + fmt(e.base) + ' × редкость ' + e.rarity.toFixed(2) + (e.match ? ' × цвет ' : '') + (e.black ? ' × Black' + (e.darkOnBlack ? ' (тёмная)' : '') : '') : '';
        return '<div class="gcard' + (g.blocked ? ' locked' : '') + '">' + K.giftArt(g)
          + '<div class="row"><span class="t">' + esc(K.giftTitle(g)) + '</span></div>'
          + '<div class="row">' + K.typeBadge(g.type) + '<span class="price">' + (g.price ? '≈ ' + fmt(g.price) + ' nights' : '—') + '</span></div>'
          + K.attrLine(g) + '<div class="valbreak">' + esc(why) + (g.blocked ? '<br><span class="l">' + esc(g.blocked) + '</span>' : '') + '</div>'
          + '<div class="acts"><input class="inp num" type="number" min="1" placeholder="своя цена" data-override="' + esc(g.id) + '" style="width:120px;padding:6px 10px">'
          + '<button class="btn sm bad" data-premove="' + esc(g.id) + '">Удалить</button></div></div>';
      }).join('') : '<p class="empty">В профиле нет подарков.</p>';
    }).catch(fail);
  }

  $('#ud-inv').addEventListener('click', function (e) {
    var fz = e.target.closest('[data-gfreeze]');
    var rm = e.target.closest('[data-gremove]');
    if (fz) {
      K.api('/casino/admin/gifts/freeze', { uid: fz.dataset.gfreeze, frozen: fz.dataset.frozen !== 'true' })
        .then(function () { openUser(currentUser.login); }).catch(fail);
    } else if (rm) {
      if (!confirm('Удалить этот подарок из казино? Действие попадёт в журнал.')) return;
      K.api('/casino/admin/gifts/remove', { uid: rm.dataset.gremove }).then(function () { openUser(currentUser.login); }).catch(fail);
    }
  });
  $('#ud-xnight').addEventListener('change', function (e) {
    var id = e.target.dataset.override;
    if (!id) return;
    K.api('/casino/admin/value_override', { giftId: id, value: e.target.value }).then(function (d) {
      K.toast(d.value ? 'Цена для казино: ' + fmt(d.value) + ' nights' : 'Своя цена снята', 'w');
      loadUserXnight(currentUser.login);
    }).catch(fail);
  });
  $('#ud-xnight').addEventListener('click', function (e) {
    var rm = e.target.closest('[data-premove]');
    if (!rm) return;
    if (!confirm('Удалить подарок из профиля xnight? Используйте только для дубликатов. Действие попадёт в журнал.')) return;
    K.api('/casino/admin/gifts/remove', { login: currentUser.login, giftId: rm.dataset.premove })
      .then(function () { loadUserXnight(currentUser.login); }).catch(fail);
  });

  // -------------------------------------------------------------------------
  // Valuation settings
  // -------------------------------------------------------------------------
  var VAL_KEYS = ['blackMult', 'blackDarkMult', 'matchMult', 'hueTolerance', 'rarityRef', 'rarityWeight', 'rarityCap', 'roundTo'];
  var valDefaults = null;
  loaders.valuation = function () {
    return K.api('/casino/admin/valuation').then(function (d) {
      valDefaults = d.defaults;
      VAL_KEYS.forEach(function (k) { $('#v-' + k).value = d.valuation[k]; });
    }).catch(fail);
  };
  $('#val-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var body = {};
    VAL_KEYS.forEach(function (k) { body[k] = $('#v-' + k).value; });
    K.api('/casino/admin/valuation', body).then(function () { K.toast('Оценка сохранена. Уже внесённые подарки сохраняют свою цену.', 'w'); }).catch(fail);
  });
  $('#val-reset').onclick = function () {
    if (!valDefaults) return;
    VAL_KEYS.forEach(function (k) { $('#v-' + k).value = valDefaults[k]; });
  };

  // -------------------------------------------------------------------------
  // Anti-dupe, bank, movements
  // -------------------------------------------------------------------------
  var WHERE = { profile: 'профиль xnight', casino: 'казино' };
  function scanDupes() {
    $('#dup-scan').disabled = true;
    return K.api('/casino/admin/dupes').then(function (d) {
      $('#dup-list').innerHTML = d.groups.length ? d.groups.map(function (g) {
        return '<div class="panel" style="margin-bottom:10px;padding:14px"><b>' + (g.kind === 'id' ? 'Одна и та же запись в нескольких местах' : 'Повтор номера в коллекции')
          + '</b> <span class="muted num">' + esc(g.key) + '</span><div class="tscroll"><table><tbody>' + g.locations.map(function (l) {
            var act = l.where === 'profile'
              ? '<button class="btn sm bad" data-dup-premove="' + esc(l.giftId) + '" data-login="' + esc(l.login) + '">Удалить из профиля</button>'
              : '<div style="display:flex;gap:6px;flex-wrap:wrap">' + (l.where === 'casino' ? '<button class="btn sm" data-dup-freeze="' + esc(l.uid) + '">Заморозить</button>' : '')
                + '<button class="btn sm bad" data-dup-remove="' + esc(l.uid) + '">Удалить копию</button></div>';
            return '<tr><td>' + WHERE[l.where] + '</td><td>' + (l.login ? '@' + esc(l.login) : '—') + '</td><td><b>' + esc(l.name) + '</b></td>'
              + '<td class="m">' + (l.price ? fmt(l.price) + ' nights' : '') + '</td><td class="muted">' + esc(l.status || '') + '</td><td>' + act + '</td></tr>';
          }).join('') + '</tbody></table></div></div>';
      }).join('') : '<p class="empty" style="color:var(--win)">Дубликатов не найдено.</p>';
    }).catch(fail).then(function () { $('#dup-scan').disabled = false; });
  }
  $('#dup-scan').onclick = scanDupes;
  $('#dup-list').addEventListener('click', function (e) {
    var pr = e.target.closest('[data-dup-premove]');
    var fz = e.target.closest('[data-dup-freeze]');
    var rm = e.target.closest('[data-dup-remove]');
    var req = null;
    if (pr && confirm('Удалить эту копию из профиля xnight?')) req = K.api('/casino/admin/gifts/remove', { login: pr.dataset.login, giftId: pr.dataset.dupPremove });
    else if (fz) req = K.api('/casino/admin/gifts/freeze', { uid: fz.dataset.dupFreeze, frozen: true });
    else if (rm && confirm('Удалить эту копию из казино?')) req = K.api('/casino/admin/gifts/remove', { uid: rm.dataset.dupRemove });
    if (req) req.then(function () { K.toast('Готово', 'w'); scanDupes(); }).catch(fail);
  });


  var mvT;
  function loadMoves() {
    return K.api('/casino/admin/moves?q=' + encodeURIComponent($('#mv-q').value.trim())).then(function (d) {
      $('#mv-list').innerHTML = d.moves.length ? d.moves.map(function (m) {
        return '<tr><td class="muted">' + K.timeAgo(m.at) + '</td><td>' + (MOVE_LABEL[m.action] || esc(m.action)) + '</td>'
          + '<td><b>' + esc(m.name || '') + '</b>' + (m.price ? ' <span class="muted num">' + fmt(m.price) + ' nights</span>' : '') + '</td>'
          + '<td>' + esc(m.from || '—') + '</td><td>' + esc(m.to || '—') + '</td><td class="muted">' + esc(m.by || m.note || '') + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="empty">Записей нет.</td></tr>';
    }).catch(fail);
  }
  $('#mv-q').addEventListener('input', function () { clearTimeout(mvT); mvT = setTimeout(loadMoves, 250); });
  loaders.dupes = function () { scanDupes(); loadMoves(); };

  function applyBalance(delta, reason) {
    if (!currentUser) return;
    K.api('/casino/admin/balance', { login: currentUser.login, delta: delta, reason: reason }).then(function (d) {
      K.toast((delta > 0 ? 'Начислено ' : 'Списано ') + fmt(Math.abs(delta)) + ' nights · баланс ' + fmt(d.user.points), 'w');
      $('#bal-delta').value = '';
      $('#bal-reason').value = '';
      openUser(currentUser.login);
      loaders.users();
    }).catch(fail);
  }

  $('#bal-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var delta = parseInt($('#bal-delta').value, 10);
    if (!delta) return K.toast('Укажите сумму', 'l');
    applyBalance(delta, $('#bal-reason').value);
  });
  $('#bal-form').addEventListener('click', function (e) {
    var b = e.target.closest('[data-quick]');
    if (b) applyBalance(Number(b.dataset.quick), $('#bal-reason').value);
  });

  $('#grant-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!currentUser || !$('#grant-prize').value) return K.toast('Сначала добавьте призы', 'l');
    K.api('/casino/admin/grant_gift', { login: currentUser.login, prizeId: $('#grant-prize').value }).then(function (d) {
      K.toast('Выдан подарок: ' + K.giftTitle(d.gift), 'w');
      openUser(currentUser.login);
    }).catch(fail);
  });

  // -------------------------------------------------------------------------
  // Site shop: moved to the xnight admin panel («Магазин» tab).
  // -------------------------------------------------------------------------
  loaders.shop = function () { return Promise.resolve(); };

  // -------------------------------------------------------------------------
  // Prizes
  // -------------------------------------------------------------------------
  var pzType = 'plain';
  var editingId = null;
  var tablesFor = null;
  var tables = null;
  var HINTS = {
    plain: 'Оригинальный подарок без улучшения.',
    random: 'Улучшенный подарок: модель, фон и узор выпадают случайно по реальным шансам Telegram.',
    black: 'Улучшенный подарок с чёрным фоном. Модель и узор случайны, либо выберите конкретные. Цена по умолчанию — с множителем «Чёрный фон» из оценки.',
  };

  function fillPrizeSelects() {
    var opts = prizes.filter(function (p) { return p.enabled; }).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' · ' + K.TYPE_LABEL[p.type] + ' · ' + fmt(p.price) + ' nights</option>';
    }).join('');
    $('#grant-prize').innerHTML = opts || '<option value="">Нет призов</option>';
    $('#pr-prize').innerHTML = '<option value="">— без подарка —</option>' + opts;
    $('#cs-cover').innerHTML = '<option value="">самый дорогой из кейса</option>' + opts;
  }

  loaders.prizes = function () {
    return K.api('/casino/admin/prizes').then(function (d) {
      prizes = d.prizes;
      fillPrizeSelects();
      renderItemOptions();
      $('#pz-list').innerHTML = prizes.length ? prizes.map(function (p) {
        var note = p.type === 'black' ? (p.model ? esc(p.model) : 'случайная модель') + ' · ' + (p.pattern ? esc(p.pattern) : 'случайный узор') : K.TYPE_LABEL[p.type];
        return '<div class="gcard' + (p.enabled ? '' : ' locked') + '">' + K.giftArt(p)
          + '<div class="row"><span class="t">' + esc(p.name) + '</span></div>'
          + '<div class="row">' + K.typeBadge(p.type) + '<span class="price">' + fmt(p.price) + ' nights</span></div>'
          + '<div class="muted" style="font-size:12px">' + esc(p.giftKey) + ' · ' + note
          + (p.maxSupply ? ' · тираж ' + fmt(p.soldCount) + '/' + fmt(p.maxSupply) : '')
          + (p.priceOverride ? ' · своя цена' : '')
          + (p.missing ? ' · <span class="l">нет в каталоге</span>' : p.soldOut ? ' · <span class="l">распродан</span>' : '')
          + (p.enabled ? '' : ' · выключен') + '</div>'
          + '<div class="acts"><button class="btn sm" data-edit="' + esc(p.id) + '">Изменить</button>'
          + '<button class="btn sm" data-toggle="' + esc(p.id) + '">' + (p.enabled ? 'Выключить' : 'Включить') + '</button>'
          + '<button class="btn sm bad" data-del="' + esc(p.id) + '">Удалить</button></div></div>';
      }).join('') : '<p class="empty">Призов нет. Добавьте первый подарок выше.</p>';
    }).catch(fail);
  };

  // Gifts that already have a prize of the chosen kind leave the list; they
  // stay for the other kinds until those are added too. Black prizes can be
  // several per gift (different models), so that list is never filtered.
  function renderItemOptions() {
    if (!shopItems || !shopItems.length) return;
    var keep = $('#pz-item').value;
    var editing = editingId && prizes.find(function (p) { return p.id === editingId; });
    var taken = {};
    if (pzType !== 'black') {
      (prizes || []).forEach(function (p) {
        if (p.type === pzType && (!editing || p.id !== editing.id)) taken[p.itemId] = true;
      });
    }
    var list = shopItems.filter(function (i) {
      if (taken[i.id]) return false;
      if (pzType !== 'plain' && i.upgradable === false) return false;
      return true;
    });
    $('#pz-item').innerHTML = '<option value="">' + (list.length ? '— выберите —' : '— все подарки этого вида уже добавлены —') + '</option>' + list.map(function (i) {
      var supply = i.maxSupply ? ' · ' + fmt(i.soldCount) + '/' + fmt(i.maxSupply) : '';
      if (i.hidden) supply += ' · скрыт';
      return '<option value="' + esc(i.id) + '">' + esc(i.name) + ' · ' + fmt(i.price) + ' nights' + supply + '</option>';
    }).join('');
    $('#pz-item').value = list.some(function (i) { return i.id === keep; }) ? keep : '';
    var left = $('#pz-left');
    if (left) left.textContent = pzType === 'black' ? '' : 'Осталось добавить: ' + list.length + ' из ' + shopItems.length;
    priceHint();
  }

  function loadCatalog() {
    return K.api('/casino/admin/shop_items').then(function (d) {
      shopItems = d.items;
      renderItemOptions();
    }).catch(fail);
  }

  function currentItem() {
    var id = $('#pz-item').value;
    return shopItems.find(function (i) { return i.id === id; }) || null;
  }

  function priceHint() {
    var item = currentItem();
    if (!item) { $('#pz-price-hint').textContent = ''; return; }
    var value = pzType === 'plain' ? item.price : item.price + item.upgradePrice;
    $('#pz-price-hint').textContent = 'Цена из магазина: ' + fmt(value) + ' nights'
      + (pzType === 'plain' ? '' : ' (' + fmt(item.price) + ' + улучшение ' + fmt(item.upgradePrice) + ')');
    $('#pz-price').placeholder = fmt(value);
  }

  function loadSync() {
    return K.api('/casino/admin/overview').then(function (d) {
      var s = d.sync;
      $('#sync-go').hidden = !s.url;
      if (!s.url) {
        $('#sync-status').textContent = 'Казино работает на основном сервере: цены, тираж и номера общие с сайтом, синхронизация не нужна.';
        return;
      }
      var last = s.last;
      $('#sync-status').textContent = 'Источник: ' + s.url + '. ' + (last
        ? 'Последняя синхронизация: ' + K.timeAgo(last.at) + ' — новых ' + last.added + ', обновлено ' + last.updated
          + (last.counters == null ? '. Номера: сайт пока не отдаёт счётчики (нужно обновить сервер xnight.online).'
            : ', номеров сдвинуто ' + last.counters + '.')
        : 'Ещё не синхронизировалось.');
    }).catch(fail);
  }

  $('#sync-go').onclick = function () {
    $('#sync-go').disabled = true;
    K.api('/casino/admin/sync', {}).then(function () {
      K.toast('Каталог синхронизирован', 'w');
      loadSync();
      loadCatalog();
      loaders.prizes();
    }).catch(fail).then(function () { $('#sync-go').disabled = false; });
  };

  function loadTables(force) {
    var item = currentItem();
    var gift = item ? item.giftKey : '';
    if (!gift || pzType !== 'black') return Promise.resolve();
    if (!force && tablesFor === gift) return Promise.resolve();
    tablesFor = gift;
    $('#pz-model').innerHTML = '<option>Загрузка…</option>';
    $('#pz-pattern').innerHTML = '<option>Загрузка…</option>';
    return K.api('/casino/admin/catalog/' + encodeURIComponent(gift)).then(function (d) {
      tables = d;
      var opt = function (e) {
        return '<option value="' + esc(e.name) + '">' + esc(e.name) + ' · ' + e.rarityPercent + '%</option>';
      };
      $('#pz-model').innerHTML = '<option value="">— случайная —</option>' + d.models.map(opt).join('');
      $('#pz-pattern').innerHTML = '<option value="">— случайный —</option>' + d.patterns.map(opt).join('');
      preview();
    }).catch(function (err) {
      tables = null;
      $('#pz-model').innerHTML = '';
      $('#pz-pattern').innerHTML = '';
      fail(err);
    });
  }

  function draftPrize() {
    var item = currentItem();
    var gift = item ? item.giftKey : '';
    if (!gift) return null;
    var enc = encodeURIComponent(gift);
    var p = { type: pzType, name: gift };
    if (pzType === 'black' && tables) {
      var model = $('#pz-model').value;
      var pattern = $('#pz-pattern').value;
      p.img = model ? 'https://api.changes.tg/model/' + enc + '/' + encodeURIComponent(model) + '.png?size=256'
        : 'https://api.changes.tg/original/' + enc + '.png?size=256';
      p.patternUrl = pattern ? 'https://api.changes.tg/symbol/' + enc + '/' + encodeURIComponent(pattern) + '.png?size=128' : null;
      p.backdrop = { centerColor: '#363738', edgeColor: '#0e0f0f', patternColor: '#6c6868' };
    } else {
      p.img = pzType === 'plain' && item.img ? item.img : 'https://api.changes.tg/original/' + enc + '.png?size=256';
    }
    return p;
  }

  function preview() {
    var p = draftPrize();
    $('#pz-preview').innerHTML = p ? K.giftArt(p) : '';
  }

  function setType(v) {
    pzType = v;
    setSeg('pz-type', v);
    $('#pz-type-hint').textContent = HINTS[v];
    $('#pz-black').hidden = v !== 'black';
    renderItemOptions();
    loadTables().then(preview);
    preview();
    priceHint();
  }
  seg('pz-type', setType);
  $('#pz-item').addEventListener('change', function () { loadTables().then(preview); preview(); priceHint(); });
  $('#pz-model').addEventListener('change', preview);
  $('#pz-pattern').addEventListener('change', preview);

  function resetPrizeForm() {
    editingId = null;
    $('#pz-form').reset();
    $('#pz-title').textContent = 'Новый приз';
    $('#pz-save').textContent = 'Добавить приз';
    $('#pz-cancel').hidden = true;
    setType('plain');
  }
  $('#pz-cancel').onclick = resetPrizeForm;

  $('#pz-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var body = {
      id: editingId,
      itemId: $('#pz-item').value,
      name: $('#pz-name').value.trim(),
      type: pzType,
      priceOverride: $('#pz-price').value,
      model: pzType === 'black' ? $('#pz-model').value : null,
      pattern: pzType === 'black' ? $('#pz-pattern').value : null,
    };
    $('#pz-save').disabled = true;
    K.api('/casino/admin/prizes', body).then(function () {
      K.toast(editingId ? 'Приз обновлён' : 'Приз добавлен', 'w');
      resetPrizeForm();
      loaders.prizes();
    }).catch(fail).then(function () { $('#pz-save').disabled = false; });
  });

  $('#imp-go').onclick = function () {
    var types = [];
    if ($('#imp-plain').checked) types.push('plain');
    if ($('#imp-random').checked) types.push('random');
    if (!types.length) return K.toast('Выберите виды призов', 'l');
    if (!confirm('Добавить все подарки магазина как призы (' + types.map(function (t) { return K.TYPE_LABEL[t]; }).join(' и ') + ')?')) return;
    $('#imp-go').disabled = true;
    $('#imp-result').textContent = 'Импорт… это может занять до минуты.';
    K.api('/casino/admin/prizes/import_all', { types: types, includeHidden: $('#imp-hidden').checked }).then(function (d) {
      $('#imp-result').textContent = 'Добавлено: ' + d.added + ' · уже были: ' + d.skipped
        + (d.failed.length ? ' · не удалось: ' + d.failed.length + ' (' + d.failed.slice(0, 5).map(function (f) { return f.name; }).join(', ') + (d.failed.length > 5 ? '…' : '') + ')' : '');
      K.toast('Импортировано призов: ' + d.added, 'w');
      loaders.prizes();
    }).catch(fail).then(function () { $('#imp-go').disabled = false; });
  };

  $('#pz-list').addEventListener('click', function (e) {
    var ed = e.target.closest('[data-edit]');
    var tg = e.target.closest('[data-toggle]');
    var dl = e.target.closest('[data-del]');
    if (ed) {
      var p = prizes.find(function (x) { return x.id === ed.dataset.edit; });
      if (!p) return;
      editingId = p.id;
      pzType = p.type;
      renderItemOptions();
      $('#pz-item').value = p.itemId || '';
      $('#pz-name').value = '';
      $('#pz-price').value = p.priceOverride || '';
      $('#pz-title').textContent = 'Изменить приз';
      $('#pz-save').textContent = 'Сохранить';
      $('#pz-cancel').hidden = false;
      setSeg('pz-type', p.type);
      $('#pz-type-hint').textContent = HINTS[p.type];
      $('#pz-black').hidden = p.type !== 'black';
      priceHint();
      loadTables(true).then(function () {
        if (p.type === 'black') {
          $('#pz-model').value = p.model;
          $('#pz-pattern').value = p.pattern;
        }
        preview();
      });
      preview();
      $('#pz-form').scrollIntoView({ behavior: 'smooth' });
    } else if (tg) {
      var cur = prizes.find(function (x) { return x.id === tg.dataset.toggle; });
      K.api('/casino/admin/prizes/toggle', { id: cur.id, enabled: !cur.enabled }).then(loaders.prizes).catch(fail);
    } else if (dl) {
      if (!confirm('Удалить приз? Уже выданные подарки останутся у игроков.')) return;
      K.api('/casino/admin/prizes/delete', { id: dl.dataset.del }).then(loaders.prizes).catch(fail);
    }
  });

  // -------------------------------------------------------------------------
  // Cases
  // -------------------------------------------------------------------------
  var csItems = [];
  var csEditing = null;
  var csImage = null;
  var CASE_ART = [
    ['01-bomzh', 'Бомж'], ['02-worker', 'Работяга'], ['03-standard', 'Стандарт'], ['04-black', 'Black'],
    ['05-major', 'Мажор'], ['06-toxic', 'Toxic'], ['07-frost', 'Frost'], ['08-love', 'Love'],
    ['09-hell', 'Hell'], ['10-pepe', 'Plush Pepe'],
  ];

  function caseArtHtml(src) { return '<img src="' + esc(src) + '" alt="">'; }

  function setCsImage(src) {
    csImage = src || null;
    $('#cs-image-preview').innerHTML = csImage ? caseArtHtml(csImage) : '<span class="muted">нет</span>';
    document.querySelectorAll('#cs-presets [data-art]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.art === csImage));
    });
  }

  $('#cs-presets').innerHTML = CASE_ART.map(function (a) {
    var src = '/assets/cases/' + a[0] + '.png';
    return '<button type="button" class="case-art" data-art="' + src + '" data-name="' + esc(a[1]) + '" title="' + esc(a[1]) + '" aria-pressed="false">' + caseArtHtml(src) + '</button>';
  }).join('');
  $('#cs-presets').addEventListener('click', function (e) {
    var b = e.target.closest('[data-art]');
    if (!b) return;
    setCsImage(b.dataset.art);
    if (!$('#cs-name').value.trim()) $('#cs-name').value = b.dataset.name;
  });
  $('#cs-image-file').addEventListener('change', function (e) {
    var file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|webp)$/.test(file.type)) return K.toast('Нужен PNG или WebP', 'l');
    if (file.size > 2 * 1024 * 1024) return K.toast('Картинка больше 2 МБ', 'l');
    var reader = new FileReader();
    reader.onload = function () { setCsImage(reader.result); };
    reader.readAsDataURL(file);
  });
  $('#cs-image-pick').onclick = function () { $('#cs-image-file').click(); };
  $('#cs-image-clear').onclick = function () { setCsImage(null); };
  setCsImage(null);

  function loadCases() {
    return K.api('/casino/admin/cases').then(function (d) {
      cases = d.cases;
      $('#pr-case').innerHTML = '<option value="">— без кейса —</option>' + cases.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.name) + ' · ' + fmt(c.price) + ' nights</option>';
      }).join('');
      renderCaseList();
    }).catch(fail);
  }

  loaders.cases = function () {
    var ready = prizes.length ? Promise.resolve() : loaders.prizes();
    return ready.then(function () { renderCsItems(); return loadCases(); });
  };

  function prizeById(id) { return prizes.find(function (p) { return p.id === id; }); }

  function csTotals() {
    var total = csItems.reduce(function (sum, it) { return sum + (it.weight > 0 ? it.weight : 0); }, 0);
    var ev = total ? csItems.reduce(function (sum, it) {
      var p = prizeById(it.prizeId);
      return sum + (p && it.weight > 0 ? p.price * it.weight : 0);
    }, 0) / total : 0;
    return { total: total, ev: ev };
  }

  function renderCsEv() {
    var t = csTotals();
    var price = parseInt($('#cs-price').value, 10) || 0;
    $('#cs-ev').textContent = 'Средний выигрыш: ' + fmt(t.ev) + ' nights'
      + (price ? ' · возврат игрокам ' + ((t.ev / price) * 100).toFixed(1) + '% от цены кейса' : '');
    document.querySelectorAll('#cs-items [data-chance]').forEach(function (el) {
      var it = csItems[Number(el.dataset.chance)];
      el.textContent = t.total && it.weight > 0 ? ((it.weight / t.total) * 100).toFixed(2) + '%' : '—';
    });
  }

  function renderCsItems() {
    var opts = prizes.map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' · ' + K.TYPE_LABEL[p.type] + '</option>';
    }).join('');
    $('#cs-items').innerHTML = csItems.length ? csItems.map(function (it, i) {
      var p = prizeById(it.prizeId);
      return '<tr><td><select class="inp" data-cs-prize="' + i + '">' + opts + '</select></td>'
        + '<td class="m">' + (p ? fmt(p.price) : '—') + '</td>'
        + '<td><input class="inp num" type="number" min="1" value="' + it.weight + '" data-cs-weight="' + i + '" style="width:100px"></td>'
        + '<td class="m" data-chance="' + i + '"></td>'
        + '<td><button class="btn sm bad" type="button" data-cs-del="' + i + '">Убрать</button></td></tr>';
    }).join('') : '<tr><td colspan="5" class="empty">Добавьте подарки в кейс.</td></tr>';
    csItems.forEach(function (it, i) { $('[data-cs-prize="' + i + '"]').value = it.prizeId; });
    renderCsEv();
  }

  $('#cs-add').onclick = function () {
    if (!prizes.length) return K.toast('Сначала добавьте подарки-призы', 'l');
    csItems.push({ prizeId: prizes[0].id, weight: 10 });
    renderCsItems();
  };
  $('#cs-items').addEventListener('change', function (e) {
    var i = e.target.dataset.csPrize;
    if (i != null) { csItems[Number(i)].prizeId = e.target.value; renderCsItems(); }
  });
  $('#cs-items').addEventListener('input', function (e) {
    var i = e.target.dataset.csWeight;
    if (i != null) { csItems[Number(i)].weight = parseInt(e.target.value, 10) || 0; renderCsEv(); }
  });
  $('#cs-items').addEventListener('click', function (e) {
    var b = e.target.closest('[data-cs-del]');
    if (b) { csItems.splice(Number(b.dataset.csDel), 1); renderCsItems(); }
  });
  $('#cs-price').addEventListener('input', renderCsEv);

  function resetCaseForm() {
    csEditing = null;
    csItems = [];
    $('#cs-form').reset();
    $('#cs-title').textContent = 'Новый кейс';
    $('#cs-save').textContent = 'Создать кейс';
    $('#cs-cancel').hidden = true;
    setCsImage(null);
    renderCsItems();
  }
  $('#cs-cancel').onclick = resetCaseForm;

  $('#cs-form').addEventListener('submit', function (e) {
    e.preventDefault();
    $('#cs-save').disabled = true;
    K.api('/casino/admin/cases', {
      id: csEditing,
      name: $('#cs-name').value.trim(),
      price: $('#cs-price').value,
      coverPrizeId: $('#cs-cover').value || null,
      image: csImage,
      items: csItems,
    }).then(function () {
      K.toast(csEditing ? 'Кейс сохранён' : 'Кейс создан', 'w');
      resetCaseForm();
      loadCases();
    }).catch(fail).then(function () { $('#cs-save').disabled = false; });
  });

  function renderCaseList() {
    $('#cs-list').innerHTML = cases.length ? cases.map(function (c) {
      return '<div class="gcard' + (c.enabled ? '' : ' locked') + '">' + (c.image ? '<div class="case-art">' + caseArtHtml(c.image) + '</div>' : c.cover ? K.giftArt(c.cover) : '')
        + '<div class="row"><span class="t">' + esc(c.name) + '</span><span class="price">' + fmt(c.price) + ' nights</span></div>'
        + '<div class="muted" style="font-size:12px">' + c.items.length + ' подарков · средний выигрыш ' + fmt(c.expectedValue)
        + ' nights · возврат ' + c.rtp + '%' + (c.openable ? '' : ' · <span class="l">нечего выдавать</span>')
        + (c.enabled ? '' : ' · выключен') + '</div>'
        + '<div class="acts"><button class="btn sm" data-cs-edit="' + esc(c.id) + '">Изменить</button>'
        + '<button class="btn sm" data-cs-toggle="' + esc(c.id) + '">' + (c.enabled ? 'Выключить' : 'Включить') + '</button>'
        + '<button class="btn sm bad" data-cs-remove="' + esc(c.id) + '">Удалить</button></div></div>';
    }).join('') : '<p class="empty">Кейсов нет. Создайте первый выше.</p>';
  }

  $('#cs-list').addEventListener('click', function (e) {
    var ed = e.target.closest('[data-cs-edit]');
    var tg = e.target.closest('[data-cs-toggle]');
    var rm = e.target.closest('[data-cs-remove]');
    if (ed) {
      var c = cases.find(function (x) { return x.id === ed.dataset.csEdit; });
      csEditing = c.id;
      $('#cs-name').value = c.name;
      $('#cs-price').value = c.price;
      $('#cs-cover').value = c.coverPrizeId || '';
      setCsImage(c.image);
      csItems = c.items.map(function (it) { return { prizeId: it.prizeId, weight: it.weight }; });
      $('#cs-title').textContent = 'Изменить кейс';
      $('#cs-save').textContent = 'Сохранить';
      $('#cs-cancel').hidden = false;
      renderCsItems();
      $('#cs-form').scrollIntoView({ behavior: 'smooth' });
    } else if (tg) {
      var cur = cases.find(function (x) { return x.id === tg.dataset.csToggle; });
      K.api('/casino/admin/cases/toggle', { id: cur.id, enabled: !cur.enabled }).then(loadCases).catch(fail);
    } else if (rm) {
      if (!confirm('Удалить кейс? Уже выпавшие подарки останутся у игроков.')) return;
      K.api('/casino/admin/cases/delete', { id: rm.dataset.csRemove }).then(loadCases).catch(fail);
    }
  });

  // -------------------------------------------------------------------------
  // Promo codes
  // -------------------------------------------------------------------------
  loaders.promo = function () {
    var ready = (prizes.length ? Promise.resolve() : loaders.prizes()).then(loadCases);
    return ready.then(function () { return K.api('/casino/admin/promo'); }).then(function (d) {
      var byId = {};
      prizes.forEach(function (p) { byId[p.id] = p; });
      $('#pr-list').innerHTML = d.promoCodes.length ? d.promoCodes.map(function (p) {
        var reward = [];
        if (p.points) reward.push(fmt(p.points) + ' nights (старый промокод, звёзды не начисляются)');
        if (p.prizeId) reward.push(byId[p.prizeId] ? esc(byId[p.prizeId].name) : 'удалённый приз');
        if (p.caseId) {
          var cs = cases.find(function (x) { return x.id === p.caseId; });
          reward.push('кейс «' + (cs ? esc(cs.name) : 'удалён') + '»');
        }
        var expired = p.expiresAt && p.expiresAt < Date.now();
        var status = !p.active ? 'rejected">выключен' : expired ? 'rejected">истёк'
          : (p.maxUses && p.uses >= p.maxUses) ? 'pending">исчерпан' : 'approved">активен';
        return '<tr><td><button class="btn sm" data-copy="' + esc(p.code) + '" title="Скопировать"><span class="num">' + esc(p.code) + '</span></button></td>'
          + '<td>' + reward.join(' + ') + '</td>'
          + '<td class="m">' + fmt(p.uses) + ' / ' + (p.maxUses ? fmt(p.maxUses) : '∞') + '</td>'
          + '<td class="muted">' + (p.expiresAt ? K.timeAgo(p.expiresAt) : 'бессрочно') + '</td>'
          + '<td><span class="status ' + status + '</span></td>'
          + '<td><div style="display:flex;gap:6px"><button class="btn sm" data-ptoggle="' + esc(p.code) + '" data-active="' + p.active + '">'
          + (p.active ? 'Выключить' : 'Включить') + '</button><button class="btn sm bad" data-pdel="' + esc(p.code) + '">Удалить</button></div></td></tr>';
      }).join('') : '<tr><td colspan="6" class="empty">Промокодов пока нет.</td></tr>';
    }).catch(fail);
  };

  $('#pr-form').addEventListener('submit', function (e) {
    e.preventDefault();
    K.api('/casino/admin/promo', {
      code: $('#pr-code').value,
      prizeId: $('#pr-prize').value || null,
      caseId: $('#pr-case').value || null,
      maxUses: $('#pr-uses').value,
      expiresInHours: $('#pr-hours').value,
    }).then(function (d) {
      K.toast('Промокод ' + d.promo.code + ' создан', 'w');
      $('#pr-code').value = '';
      loaders.promo();
    }).catch(fail);
  });

  $('#pr-list').addEventListener('click', function (e) {
    var cp = e.target.closest('[data-copy]');
    var tg = e.target.closest('[data-ptoggle]');
    var dl = e.target.closest('[data-pdel]');
    if (cp) {
      navigator.clipboard.writeText(cp.dataset.copy).then(function () { K.toast('Скопировано: ' + cp.dataset.copy); })
        .catch(function () { /* nothing to do */ });
    } else if (tg) {
      K.api('/casino/admin/promo/toggle', { code: tg.dataset.ptoggle, active: tg.dataset.active !== 'true' })
        .then(loaders.promo).catch(fail);
    } else if (dl) {
      if (!confirm('Удалить промокод ' + dl.dataset.pdel + '?')) return;
      K.api('/casino/admin/promo/delete', { code: dl.dataset.pdel }).then(loaders.promo).catch(fail);
    }
  });

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  K.api('/casino/admin/overview').then(function () {
    $('#app').hidden = false;
    setType('plain');
    loadCatalog();
    loadSync();
    loaders.prizes();
    show((location.hash || '#overview').slice(1));
  }).catch(function (err) {
    $('#gate').hidden = false;
    if (err.status === 401) $('#gate-msg').textContent = 'Войдите в аккаунт администратора в мессенджере.';
  });
})();
