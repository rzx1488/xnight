/**
 * Casino player page. Every outcome comes from /api/casino — this file only
 * sends the player's choices and animates the result the server returns.
 */
(function () {
  'use strict';

  var K = window.Casino;
  var $ = function (s) { return document.querySelector(s); };
  var fmt = K.fmt;
  var esc = K.esc;

  var S = {
    user: null,
    settings: { minBet: 1, maxBet: 0 },
    prizes: [],
    inventory: [],
    history: [],
    withdrawals: [],
    profileGifts: [],
    plinko: {},
  };
  var shownPoints = 0;
  var plinkoInFlight = 0;

  // -------------------------------------------------------------------------
  // Balance and shared state
  // -------------------------------------------------------------------------
  var flashTimer;
  function setPoints(p) {
    var d = p - shownPoints;
    shownPoints = p;
    $('#bal').textContent = fmt(p);
    if (typeof CS !== 'undefined' && CS && CS.open) updateCaseButton();
    if (typeof SL !== 'undefined' && SL && SL.cfg) slRenderControls();
    if (!d) return;
    var box = $('#balbox');
    box.classList.remove('up', 'down');
    box.classList.add(d > 0 ? 'up' : 'down');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { box.classList.remove('up', 'down'); }, 600);
  }

  function syncUser(user) {
    if (!user) return;
    S.user = user;
    if (!plinkoInFlight) setPoints(user.points);
  }

  function fail(err) {
    K.toast(err.message || 'Ошибка', 'l');
  }

  var refreshTimer;
  function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(loadMe, 700);
  }

  function loadMe() {
    return K.api('/casino/me').then(function (d) {
      S.settings = d.settings;
      if (typeof fillMinesSelect === 'function') fillMinesSelect();
      S.prizes = d.prizes;
      S.inventory = d.inventory;
      S.history = d.history;
      S.withdrawals = d.withdrawals;
      S.profileGifts = d.profileGifts || [];
      S.plinko = d.plinko;
      S.cases = d.cases || [];
      S.slots = d.slots || null;
      syncUser(d.user);
      renderAll();
      return d;
    });
  }

  /** Announces what a settled round paid: gifts only. */
  function announce(r, label) {
    if (!r) return;
    var gifts = r.gifts || [];
    if (gifts.length) {
      S.inventory = gifts.concat(S.inventory);
      Object.keys(S.pick).forEach(function (k) { S.pick[k] = S.pick[k].filter(owns); });
      renderInventory();
      var thumbs = gifts.slice(0, 4).map(function (g) { return '<div class="thumb">' + K.giftArt(g) + '</div>'; }).join('');
      var names = gifts.length === 1 ? esc(K.giftTitle(gifts[0]))
        : gifts.length + ' ' + plural(gifts.length, 'подарок', 'подарка', 'подарков');
      K.toast('', 'w', '<div class="drop">' + thumbs + '<div>' + (label || 'Выигрыш') + ': ' + names
        + '<small>на ' + fmt(r.paid) + ' nights' + (gifts.length > 4 ? ' · ещё ' + (gifts.length - 4) + ' в инвентаре' : '')
        + '</small></div></div>');
    } else if (r.value > 0) {
      K.toast('Не повезло с остатком: подарок не выпал', 'l');
    }
    refreshSoon();
  }

  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  // Stakes: one or more gifts from the casino inventory ------------------------
  var STAKE_GAMES = ['crash', 'mines', 'dice', 'plinko', 'upgrade'];
  S.pick = {};
  STAKE_GAMES.forEach(function (g) { S.pick[g] = []; });

  function owns(uid) {
    return S.inventory.some(function (g) { return g.uid === uid && g.status === 'owned'; });
  }
  function giftByUid(uid) {
    return S.inventory.find(function (g) { return g.uid === uid; });
  }
  function stakeValue(game) {
    return S.pick[game].reduce(function (sum, uid) { var g = giftByUid(uid); return sum + (g ? g.price : 0); }, 0);
  }

  function renderPickers() {
    var owned = S.inventory.filter(function (g) { return g.status === 'owned'; })
      .slice().sort(function (a, b) { return b.price - a.price; });
    STAKE_GAMES.forEach(function (game) {
      S.pick[game] = S.pick[game].filter(owns);
      var box = $('#' + game + '-pick');
      box.innerHTML = owned.length ? owned.map(function (g) {
        return '<button type="button" class="spk" data-spk="' + esc(g.uid) + '" aria-pressed="' + (S.pick[game].indexOf(g.uid) !== -1)
          + '" title="' + esc(K.giftTitle(g)) + ' — ' + fmt(g.price) + ' nights">' + K.giftArt(g) + '<small>' + fmt(g.price) + '</small></button>';
      }).join('') : '<p class="empty">Нет подарков. Купите их в магазине, откройте кейс или внесите из профиля.</p>';
      $('#' + game + '-total').textContent = fmt(stakeValue(game)) + ' nights' + (S.pick[game].length ? ' · ' + S.pick[game].length + ' шт.' : '');
    });
    renderUpgrade();
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-spk]');
    var clr = e.target.closest('[data-clear]');
    if (clr) {
      S.pick[clr.dataset.clear] = [];
      renderPickers();
      return;
    }
    if (!b) return;
    var game = b.closest('.stakepick').dataset.game;
    var list = S.pick[game];
    var i = list.indexOf(b.dataset.spk);
    if (i === -1) {
      if (list.length >= 20) return K.toast('Не больше 20 подарков за ставку', 'l');
      list.push(b.dataset.spk);
    } else list.splice(i, 1);
    b.setAttribute('aria-pressed', i === -1);
    $('#' + game + '-total').textContent = fmt(stakeValue(game)) + ' nights' + (list.length ? ' · ' + list.length + ' шт.' : '');
    if (game === 'upgrade') renderUpgrade();
  });

  function applyStakeUI(game, locked) {
    $('#' + game + '-pick').classList.toggle('locked', Boolean(locked));
  }

  /** The stake to send, or null (with a message) when nothing is picked. */
  function readStake(game) {
    var uids = S.pick[game].filter(owns);
    if (!uids.length) { K.toast('Выберите подарки для ставки', 'l'); return null; }
    var bet = stakeValue(game);
    if (bet < S.settings.minBet) { K.toast('Минимальная ставка — подарки на ' + fmt(S.settings.minBet) + ' nights', 'l'); return null; }
    return { body: { giftUids: uids }, cost: 0, bet: bet, uids: uids };
  }

  function consumeStake(st) {
    S.inventory = S.inventory.filter(function (x) { return st.uids.indexOf(x.uid) === -1; });
    STAKE_GAMES.forEach(function (g) { S.pick[g] = S.pick[g].filter(owns); });
    renderInventory();
  }

  function seg(id, cb) {
    var el = $('#' + id);
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || b.disabled) return;
      el.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
      cb(b.dataset.v);
    });
  }

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------
  var TABS = ['crash', 'mines', 'dice', 'plinko', 'slots', 'upgrade', 'cases', 'inventory', 'withdraw', 'promo'];
  var GAMES = ['crash', 'mines', 'dice', 'plinko', 'slots'];

  function show(tab) {
    if (TABS.indexOf(tab) === -1) tab = 'crash';
    document.querySelectorAll('nav.side button').forEach(function (b) {
      b.setAttribute('aria-current', b.dataset.tab === tab);
    });
    document.querySelectorAll('[data-panel]').forEach(function (p) { p.hidden = p.dataset.panel !== tab; });
    $('#history-panel').hidden = GAMES.indexOf(tab) === -1;
    $('#rec-wrap').hidden = GAMES.indexOf(tab) === -1 && tab !== 'upgrade' && tab !== 'cases';
    try { history.replaceState(null, '', '#' + tab); } catch (e) { /* ignore */ }
    S.tab = tab;
    if (tab !== 'slots' && SL.autoLeft > 0) SL.autoLeft = 0;
    if (tab === 'inventory' && X.tab === 'xnight') loadProfileGifts();
    requestAnimationFrame(function () { crashResize(); plinkoResize(); });
  }
  document.querySelectorAll('nav.side button').forEach(function (b) {
    b.onclick = function () { show(b.dataset.tab); };
  });
  window.addEventListener('hashchange', function () { show(location.hash.slice(1)); });

  // -------------------------------------------------------------------------
  // Lists
  // -------------------------------------------------------------------------
  var GAME_NAME = { crash: 'Crash', mines: 'Mines', dice: 'Dice', plinko: 'Plinko', upgrade: 'Апгрейд', case: 'Кейс', slots: 'Слот' };

  function giftsLine(list) {
    if (!list || !list.length) return '';
    var first = esc(list[0].title || list[0].name);
    return list.length === 1 ? first : first + ' +' + (list.length - 1);
  }

  function renderHistory() {
    var tb = $('#hist');
    if (!S.history.length) {
      tb.innerHTML = '<tr><td colspan="5" class="empty">Здесь появятся ваши ставки.</td></tr>';
      return;
    }
    tb.innerHTML = S.history.map(function (h) {
      var gifts = h.gifts || (h.gift ? [h.gift] : []);
      var slot = h.game === 'slots';
      var won = gifts.length > 0 || (slot && h.paid > 0);
      var prize = slot && won ? '+' + fmt2(h.paid) + ' nights в банк' + (h.details && h.details.bonus ? ' · бонус' : '')
        : won ? giftsLine(gifts) + ' · ' + fmt(h.paid || h.value) + ' nights' : '—';
      var stake = h.stake && h.stake.gifts ? giftsLine(h.stake.gifts) + ' · ' + fmt(h.bet) + ' nights'
        : slot ? fmt(h.bet) + ' nights' + (h.stake.slots === 'buy' ? ' · покупка бонуса' : h.stake.slots === 'ante' ? ' · двойной шанс' : '')
        : h.stake && h.stake.caseName ? esc(h.stake.caseName) + (h.stake.free ? ' · бесплатно' : ' · ' + fmt(h.bet) + ' nights')
          : fmt(h.bet) + ' nights';
      return '<tr><td><b>' + GAME_NAME[h.game] + '</b></td><td class="m">' + stake + '</td>'
        + '<td class="m">×' + Number(h.mult).toFixed(2) + '</td>'
        + '<td class="' + (won ? 'w' : 'l') + '">' + prize + '</td>'
        + '<td class="muted">' + K.timeAgo(h.at) + '</td></tr>';
    }).join('');
  }

  function renderInventory() {
    var owned = S.inventory.filter(function (g) { return g.status === 'owned'; }).length;
    $('#invCount').textContent = owned;
    $('#invCount').hidden = !owned;
    $('#inv-n-casino').textContent = S.inventory.length;

    var grid = $('#inv-grid');
    var canSell = S.settings && S.settings.sellEnabled !== false && Number(S.settings.sellRate) > 0;
    SELL.sel = SELL.sel.filter(function (id) { return S.inventory.some(function (g) { return g.uid === id && g.status === 'owned'; }); });
    if (!S.inventory.length) {
      grid.innerHTML = '<p class="empty">Пока пусто. Внесите подарки из xnight или откройте кейс.</p>';
    } else {
      grid.innerHTML = S.inventory.map(function (g) {
        var locked = g.status !== 'owned';
        var why = g.status === 'frozen' ? 'Заморожен администратором' : 'В заявке на вывод';
        var sel = SELL.sel.indexOf(g.uid) !== -1;
        return '<div class="gcard' + (locked ? ' locked' : '') + (sel ? ' sel' : '') + '">'
          + (!locked && canSell ? '<span class="chk" role="button" tabindex="0" data-sell="' + esc(g.uid) + '" aria-label="Выбрать для продажи">' + (sel ? '✓' : '') + '</span>' : '')
          + K.giftArt(g)
          + '<div class="row"><span class="t">' + esc(K.giftTitle(g)) + '</span></div>'
          + '<div class="row">' + K.typeBadge(g.type) + '<span class="price">' + fmt(g.price) + ' nights</span></div>'
          + K.attrLine(g)
          + (locked ? '<div class="muted" style="font-size:13px">' + why + '</div>'
            : '<div class="acts"><button class="btn sm ok" data-wd="' + esc(g.uid) + '">Вывести</button>'
              + (canSell ? '<button class="btn sm" data-sell1="' + esc(g.uid) + '">Продать · ' + fmt(sellPrice(g)) + '</button>' : '') + '</div>')
          + '</div>';
      }).join('');
    }
    renderSellBar(canSell);
    renderWithdrawPick();
    renderPickers();
  }

  // Selling casino gifts for nights ----------------------------------------------
  var SELL = { sel: [], busy: false };

  function sellPrice(g) {
    return Math.floor((Number(g.price) || 0) * (Number(S.settings && S.settings.sellRate) || 0));
  }

  function renderSellBar(canSell) {
    var owned = S.inventory.filter(function (g) { return g.status === 'owned'; });
    $('#sell-bar').hidden = !canSell || !owned.length;
    var sum = SELL.sel.reduce(function (a, id) {
      var g = S.inventory.find(function (x) { return x.uid === id; });
      return a + (g ? sellPrice(g) : 0);
    }, 0);
    $('#sell-count').textContent = SELL.sel.length;
    $('#sell-sum').textContent = fmt(sum) + ' nights';
    $('#sell-rate').textContent = S.settings && S.settings.sellRate ? '· ' + Math.round(S.settings.sellRate * 100) + '% от оценки' : '';
    $('#sell-go').disabled = !SELL.sel.length || SELL.busy;
  }

  var SELL_CHUNK = 1000; // matches the server cap per request

  function sell(uids) {
    if (!uids.length || SELL.busy) return;
    var total = uids.reduce(function (a, id) {
      var g = S.inventory.find(function (x) { return x.uid === id; });
      return a + (g ? sellPrice(g) : 0);
    }, 0);
    if (!window.confirm('Продать подарков: ' + uids.length + ' за ' + fmt(total) + ' nights? Деньги придут на баланс xnight.')) return;
    SELL.busy = true;
    renderSellBar(true);

    // Large inventories are sold in chunks so one request stays within the cap.
    var chunks = [];
    for (var i = 0; i < uids.length; i += SELL_CHUNK) chunks.push(uids.slice(i, i + SELL_CHUNK));
    var soldCount = 0;
    var gained = 0;
    var last = null;

    function next(idx) {
      if (idx >= chunks.length) {
        if (last) { S.inventory = last.inventory; syncUser(last.user); }
        SELL.sel = [];
        renderInventory();
        K.toast('Продано подарков: ' + soldCount + ' · +' + fmt(gained) + ' nights', 'w');
        SELL.busy = false;
        renderSellBar(true);
        return;
      }
      K.api('/casino/sell', { uids: chunks[idx] }).then(function (d) {
        last = d;
        soldCount += (d.sold ? d.sold.length : 0);
        gained += (d.total || 0);
        next(idx + 1);
      }).catch(function (e) {
        if (last) { S.inventory = last.inventory; syncUser(last.user); renderInventory(); }
        SELL.sel = [];
        SELL.busy = false;
        renderSellBar(true);
        fail(e);
      });
    }
    next(0);
  }

  $('#inv-grid').addEventListener('click', function (e) {
    var one = e.target.closest('[data-sell1]');
    if (one) { sell([one.dataset.sell1]); return; }
    var c = e.target.closest('[data-sell]');
    if (!c) return;
    var id = c.dataset.sell;
    var i = SELL.sel.indexOf(id);
    if (i === -1) SELL.sel.push(id); else SELL.sel.splice(i, 1);
    renderInventory();
  });
  $('#sell-all').onclick = function () {
    var free = S.inventory.filter(function (g) { return g.status === 'owned'; }).map(function (g) { return g.uid; });
    SELL.sel = SELL.sel.length === free.length ? [] : free;
    renderInventory();
  };
  $('#sell-go').onclick = function () { sell(SELL.sel.slice()); };

  // xnight profile gifts: valued, selectable, deposited in one go --------------
  var X = { gifts: null, loading: false, sel: [], tab: 'casino' };

  function loadProfileGifts() {
    if (X.loading) return;
    X.loading = true;
    K.api('/casino/profile_gifts').then(function (d) {
      X.gifts = d.gifts;
      X.sel = X.sel.filter(function (id) { return X.gifts.some(function (g) { return String(g.id) === id && !g.blocked; }); });
      renderDeposits();
    }).catch(fail).then(function () { X.loading = false; });
  }

  function valueNote(g) {
    var e = g.estimate;
    if (g.valueSource === 'stamp') return 'Цена закреплена при прошлом внесении';
    if (g.valueSource === 'override') return 'Цена назначена администратором';
    if (!e) return '';
    var tags = '';
    if (e.black) tags += '<span class="tag black">Black' + (e.darkOnBlack ? ' · тёмная модель' : '') + '</span>';
    if (e.match) tags += '<span class="tag match">Цвет в тон фону</span>';
    if (e.rarity > 1.01) tags += '<span class="tag rare">Редкость ×' + e.rarity.toFixed(2) + '</span>';
    return tags + '<div>База ' + fmt(e.base) + ' nights</div>';
  }

  function renderDeposits() {
    var grid = $('#dep-grid');
    if (!X.gifts) { grid.innerHTML = '<p class="empty">Загрузка подарков из xnight…</p>'; return; }
    $('#inv-n-xnight').textContent = X.gifts.length;
    if (!X.gifts.length) {
      grid.innerHTML = '<p class="empty">В профиле xnight нет подарков. Купите их в магазине мессенджера.</p>';
    } else {
      grid.innerHTML = X.gifts.map(function (g) {
        var sel = X.sel.indexOf(String(g.id)) !== -1;
        return '<div class="gcard' + (g.blocked ? ' locked' : ' pick') + (sel ? ' sel' : '') + '"'
          + (g.blocked ? '' : ' role="button" tabindex="0" data-dep="' + esc(g.id) + '"') + '>'
          + (g.blocked ? '' : '<span class="chk">' + (sel ? '✓' : '') + '</span>')
          + K.giftArt(g) + '<div class="row"><span class="t">' + esc(K.giftTitle(g)) + '</span></div>'
          + '<div class="row">' + K.typeBadge(g.type) + (g.price ? '<span class="price">≈ ' + fmt(g.price) + ' nights</span>' : '') + '</div>'
          + K.attrLine(g)
          + (g.blocked ? '<div class="muted" style="font-size:12px">' + esc(g.blocked) + '</div>' : '<div class="valbreak">' + valueNote(g) + '</div>')
          + '</div>';
      }).join('');
    }
    var sum = X.sel.reduce(function (acc, id) {
      var g = X.gifts.find(function (x) { return String(x.id) === id; });
      return acc + (g ? g.price : 0);
    }, 0);
    $('#dep-bar').hidden = !X.gifts.some(function (g) { return !g.blocked; });
    $('#dep-count').textContent = X.sel.length;
    $('#dep-sum').textContent = fmt(sum) + ' nights';
    $('#dep-go').disabled = !X.sel.length;
  }

  $('#dep-grid').addEventListener('click', function (e) {
    var c = e.target.closest('[data-dep]');
    if (!c) return;
    var id = c.dataset.dep;
    var i = X.sel.indexOf(id);
    if (i === -1) X.sel.push(id); else X.sel.splice(i, 1);
    renderDeposits();
  });
  $('#dep-grid').addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.dep) { e.preventDefault(); e.target.click(); }
  });
  $('#dep-all').onclick = function () {
    var free = X.gifts.filter(function (g) { return !g.blocked; }).map(function (g) { return String(g.id); });
    X.sel = X.sel.length === free.length ? [] : free;
    renderDeposits();
  };
  $('#dep-go').onclick = function () {
    if (!X.sel.length) return;
    $('#dep-go').disabled = true;
    K.api('/casino/deposit', { giftIds: X.sel }).then(function (d) {
      S.inventory = d.inventory;
      X.sel = [];
      renderInventory();
      K.toast('Внесено подарков: ' + d.deposited.length + ' на '
        + fmt(d.deposited.reduce(function (a, g) { return a + g.price; }, 0)) + ' nights', 'w');
      loadProfileGifts();
    }).catch(function (err) { fail(err); loadProfileGifts(); });
  };

  function showInvTab(v) {
    X.tab = v;
    $('#inv-tabs').querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.v === v); });
    $('#inv-casino').hidden = v !== 'casino';
    $('#inv-xnight').hidden = v !== 'xnight';
    if (v === 'xnight') loadProfileGifts();
  }
  $('#inv-tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (b) showInvTab(b.dataset.v);
  });

  // Withdrawals ---------------------------------------------------------------
  var pickedGift = null;

  function renderWithdrawPick() {
    var owned = S.inventory.filter(function (g) { return g.status === 'owned'; });
    if (pickedGift && !owned.some(function (g) { return g.uid === pickedGift; })) pickedGift = null;
    $('#wd-pick').innerHTML = owned.length ? owned.map(function (g) {
      return '<div class="gcard pick" role="button" tabindex="0" data-pick="' + esc(g.uid) + '" aria-pressed="'
        + (g.uid === pickedGift) + '">' + K.giftArt(g)
        + '<div class="row"><span class="t">' + esc(K.giftTitle(g)) + '</span></div>'
        + '<div class="row">' + K.typeBadge(g.type) + '<span class="price">' + fmt(g.price) + ' nights</span></div></div>';
    }).join('') : '<p class="empty">Нет подарков для вывода.</p>';
    $('#wd-submit').disabled = !owned.length;
  }

  $('#wd-pick').addEventListener('click', function (e) {
    var c = e.target.closest('[data-pick]');
    if (!c) return;
    pickedGift = c.dataset.pick;
    renderWithdrawPick();
  });
  $('#wd-pick').addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.pick) {
      e.preventDefault();
      e.target.click();
    }
  });

  function renderWithdrawals() {
    var tb = $('#wd-list');
    if (!S.withdrawals.length) {
      tb.innerHTML = '<tr><td colspan="4" class="empty">Заявок пока нет.</td></tr>';
      return;
    }
    var label = { pending: 'На рассмотрении', approved: 'Выполнена', rejected: 'Отклонена' };
    tb.innerHTML = S.withdrawals.map(function (w) {
      return '<tr><td><b>' + esc(w.gift.title || w.gift.name) + '</b></td><td>@' + esc(w.username) + '</td>'
        + '<td><span class="status ' + w.status + '">' + label[w.status] + '</span>'
        + (w.reason ? '<div class="muted" style="font-size:12px">' + esc(w.reason) + '</div>' : '') + '</td>'
        + '<td class="muted">' + K.timeAgo(w.createdAt) + '</td></tr>';
    }).join('');
  }

  $('#wd-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var username = $('#wd-user').value.trim().replace(/^@/, '');
    if (!username) return K.toast('Введите юзернейм получателя', 'l');
    if (!pickedGift) return K.toast('Выберите подарок для вывода', 'l');
    $('#wd-submit').disabled = true;
    K.api('/casino/withdraw', { giftUid: pickedGift, username: username }).then(function (d) {
      S.inventory = d.inventory;
      S.withdrawals = d.withdrawals;
      pickedGift = null;
      $('#wd-user').value = '';
      renderInventory();
      renderWithdrawals();
      X.gifts = null;
      K.toast(d.request.instant ? 'Подарок уже в вашем профиле xnight' : 'Заявка создана — ждите одобрения администратора', 'w');
    }).catch(fail).then(function () { $('#wd-submit').disabled = false; });
  });

  $('#promo-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#promo-code').value.trim();
    if (!code) return;
    K.api('/casino/promo', { code: code }).then(function (d) {
      S.inventory = d.inventory;
      syncUser(d.user);
      renderInventory();
      $('#promo-code').value = '';
      var gifts = d.reward.gifts || [];
      K.toast('Промокод активирован: ' + (gifts.map(function (g) { return K.giftTitle(g); }).join(', ') || 'готово'), 'w');
    }).catch(fail);
  });

  // -------------------------------------------------------------------------
  // Upgrade
  // -------------------------------------------------------------------------
  var U = { target: null, spinning: false, holdUntil: 0 };
  var ARC = 2 * Math.PI * 84;

  function rtp(game, fallback) {
    var v = S.settings && S.settings.rtp && Number(S.settings.rtp[game]);
    return v > 0 ? v : fallback;
  }

  function upgChance(stake, price) {
    return Math.floor((rtp('upgrade', 0.9) * stake / price) * 10000) / 10000;
  }

  function upgState() {
    var v = stakeValue('upgrade');
    var t = U.target && S.prizes.find(function (p) { return p.id === U.target; });
    if (!t) return { v: v, t: null, ok: false, msg: 'Выберите подарок-цель' };
    if (!v) return { v: v, t: t, ok: false, msg: 'Выберите свои подарки' };
    if (t.price <= v) return { v: v, t: t, ok: false, msg: 'Цель должна быть дороже ставки' };
    var c = upgChance(v, t.price);
    if (c > 0.9) return { v: v, t: t, c: c, ok: false, msg: 'Шанс выше 90% — выберите цель дороже' };
    if (c < 0.01) return { v: v, t: t, c: c, ok: false, msg: 'Шанс ниже 1% — добавьте подарков' };
    return { v: v, t: t, c: c, ok: true, msg: 'Шанс на апгрейд' };
  }

  function renderUpgrade() {
    if (!S.prizes) return;
    var v = stakeValue('upgrade');
    var list = S.prizes.filter(function (p) { return !p.soldOut; }).slice().sort(function (a, b) { return a.price - b.price; });
    $('#upg-list').innerHTML = list.length ? list.map(function (p) {
      var c = v ? upgChance(v, p.price) : null;
      var usable = v && p.price > v && c >= 0.01 && c <= 0.9;
      return '<div class="gcard pick' + (v && !usable ? ' off' : '') + '" role="button" tabindex="0" data-target="' + esc(p.id)
        + '" aria-pressed="' + (p.id === U.target) + '">' + K.giftArt(p)
        + '<div class="row"><span class="t">' + esc(p.name) + '</span></div>'
        + '<div class="row"><span class="price">' + fmt(p.price) + ' nights</span>'
        + (usable ? '<span class="chance">' + (c * 100).toFixed(2) + '%</span>' : '') + '</div></div>';
    }).join('') : '<p class="empty">Администратор ещё не добавил подарки.</p>';

    // Keep the spinner and its verdict on screen while a round plays out.
    if (U.spinning || Date.now() < U.holdUntil) return;
    var st = upgState();
    var len = st.c && st.ok ? st.c * ARC : 0;
    $('#upg-arc').style.strokeDasharray = len + ' ' + ARC;
    var center = $('.upg-center');
    center.classList.remove('w', 'l');
    $('#upg-chance').textContent = st.c ? (st.c * 100).toFixed(2) + '%' : '—';
    $('#upg-msg').textContent = st.msg;
    $('#upg-target').innerHTML = st.t ? K.giftArt(st.t) + '<div class="t" style="margin-top:6px;font-weight:800">' + esc(st.t.name)
      + '</div><div class="price" style="color:var(--gold);font-family:var(--mono)">' + fmt(st.t.price) + ' nights</div>' : '';
    var go = $('#upgrade-go');
    go.disabled = !st.ok;
    go.textContent = st.ok ? 'Улучшить · ' + (st.c * 100).toFixed(2) + '%' : (st.t ? 'Улучшить' : 'Выберите цель');
  }

  $('#upg-list').addEventListener('click', function (e) {
    var c = e.target.closest('[data-target]');
    if (!c || U.spinning) return;
    U.target = c.dataset.target;
    renderUpgrade();
  });

  $('#upgrade-go').onclick = function () {
    var state = upgState();
    if (!state.ok || U.spinning) return;
    var st = readStake('upgrade');
    if (!st) return;
    U.spinning = true;
    $('#upgrade-go').disabled = true;
    applyStakeUI('upgrade', true);
    K.api('/casino/upgrade', { giftUids: st.uids, prizeId: U.target }).then(function (d) {
      consumeStake(st);
      var r = d.result;
      var needle = $('#upg-needle');
      needle.style.transition = 'none';
      needle.style.transform = 'rotate(0deg)';
      void needle.getBoundingClientRect();
      needle.style.transition = 'transform 3.2s cubic-bezier(.15,.8,.2,1)';
      needle.style.transform = 'rotate(' + (1800 + r.roll * 360) + 'deg)';
      setTimeout(function () {
        U.spinning = false;
        U.holdUntil = Date.now() + 2400;
        applyStakeUI('upgrade', false);
        var center = $('.upg-center');
        center.classList.add(r.win ? 'w' : 'l');
        $('#upg-chance').textContent = r.win ? 'Есть!' : 'Мимо';
        $('#upg-msg').textContent = (r.chance * 100).toFixed(2) + '% · выпало ' + (r.roll * 100).toFixed(2);
        if (r.win) announce(r, 'Апгрейд'); else { K.toast('Апгрейд не удался — подарки сгорели', 'l'); refreshSoon(); }
        setTimeout(renderUpgrade, 2500);
      }, 3300);
    }).catch(function (err) {
      U.spinning = false;
      applyStakeUI('upgrade', false);
      fail(err);
      renderUpgrade();
    });
  };

  // -------------------------------------------------------------------------
  // Cases
  // -------------------------------------------------------------------------
  var CS = { open: null, count: 1, spinning: false };

  function currentCase() {
    return (S.cases || []).find(function (c) { return c.id === CS.open; }) || null;
  }

  function renderCases() {
    var grid = $('#cases-grid');
    var cases = S.cases || [];
    grid.innerHTML = cases.length ? cases.map(function (c) {
      return '<div class="gcard case-card" role="button" tabindex="0" data-case="' + esc(c.id) + '">'
        + (c.image ? '<div class="case-art"><img src="' + esc(c.image) + '" alt="" loading="lazy"></div>' : c.cover ? K.giftArt(c.cover) : '')
        + '<div class="row"><span class="t">' + esc(c.name) + '</span></div>'
        + '<div class="row"><span class="muted" style="font-size:12px">' + c.items.length + ' ' + plural(c.items.length, 'подарок', 'подарка', 'подарков')
        + '</span><span class="price">' + fmt(c.price) + ' nights</span></div></div>';
    }).join('') : '<p class="empty">Кейсов пока нет.</p>';
    if (CS.open && !CS.spinning) {
      if (!currentCase()) closeCase(); else { renderCaseItems(); updateCaseButton(); }
    }
  }

  function renderCaseItems() {
    var c = currentCase();
    if (!c) return;
    $('#case-title').textContent = c.name + ' · ' + fmt(c.price) + ' nights';
    $('#case-hero').hidden = !c.image;
    if (c.image && $('#case-hero img').getAttribute('src') !== c.image) $('#case-hero img').src = c.image;
    $('#case-items').innerHTML = c.items.map(function (it) {
      return '<div class="gcard">' + K.giftArt(it.prize) + '<div class="row"><span class="t">' + esc(it.prize.name) + '</span></div>'
        + '<div class="row"><span class="price">' + fmt(it.prize.price) + ' nights</span><span class="chance">' + it.chance + '%</span></div>'
        + '<div>' + K.typeBadge(it.prize.type) + '</div></div>';
    }).join('');
  }

  function weightedItem(c) {
    var r = Math.random() * 100;
    for (var i = 0; i < c.items.length; i += 1) {
      r -= c.items[i].chance;
      if (r < 0) return c.items[i].prize;
    }
    return c.items[c.items.length - 1].prize;
  }

  var HIT = 30;
  function buildReels(results) {
    var c = currentCase();
    if (!c || !c.items.length) { $('#case-reels').innerHTML = ''; return []; }
    var n = results ? results.length : CS.count;
    var small = n > 1;
    var html = '';
    for (var i = 0; i < n; i += 1) {
      var cells = '';
      for (var k = 0; k < HIT + 6; k += 1) {
        var g = results && k === HIT ? results[i] : weightedItem(c);
        cells += '<div class="ritem"' + (results && k === HIT ? ' data-hit="1"' : '') + '>' + K.giftArt(g) + '<small>' + fmt(g.price) + '</small></div>';
      }
      html += '<div class="reel' + (small ? ' small' : '') + '"><div class="strip">' + cells + '</div></div>';
    }
    $('#case-reels').innerHTML = html;
    return Array.prototype.slice.call(document.querySelectorAll('#case-reels .reel'));
  }

  function spinReels(reels) {
    reels.forEach(function (reel, idx) {
      var strip = reel.querySelector('.strip');
      var item = strip.children[HIT];
      var w = item.getBoundingClientRect().width + 8;
      var jitter = (Math.random() - 0.5) * (w - 8) * 0.7;
      var offset = HIT * w + (w - 8) / 2 - reel.clientWidth / 2 + jitter;
      strip.style.transition = 'transform ' + (4.6 + idx * 0.25) + 's cubic-bezier(.08,.6,.12,1)';
      requestAnimationFrame(function () { strip.style.transform = 'translateX(' + (-offset) + 'px)'; });
    });
  }

  function updateCaseButton() {
    var c = currentCase();
    var b = $('#case-open');
    if (!c) return;
    var cost = c.price * CS.count;
    b.textContent = 'Открыть за ' + fmt(cost) + ' nights';
    b.disabled = CS.spinning || shownPoints < cost || !c.openable;
  }

  function openCaseView(id) {
    CS.open = id;
    $('#cases-list-view').hidden = true;
    $('#case-view').hidden = false;
    renderCaseItems();
    buildReels(null);
    updateCaseButton();
  }
  function closeCase() {
    if (CS.spinning) return;
    CS.open = null;
    $('#cases-list-view').hidden = false;
    $('#case-view').hidden = true;
  }

  $('#cases-grid').addEventListener('click', function (e) {
    var c = e.target.closest('[data-case]');
    if (c) openCaseView(c.dataset.case);
  });
  $('#cases-grid').addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.case) { e.preventDefault(); openCaseView(e.target.dataset.case); }
  });
  $('#case-back').onclick = closeCase;
  seg('case-count', function (v) {
    if (CS.spinning) return;
    CS.count = Number(v);
    buildReels(null);
    updateCaseButton();
  });

  $('#case-open').onclick = function () {
    var c = currentCase();
    if (!c || CS.spinning) return;
    CS.spinning = true;
    updateCaseButton();
    K.api('/casino/cases/open', { caseId: c.id, count: CS.count }).then(function (d) {
      syncUser(d.user);
      var r = d.result;
      var reels = buildReels(r.gifts);
      spinReels(reels);
      setTimeout(function () {
        document.querySelectorAll('#case-reels [data-hit]').forEach(function (el) { el.classList.add('hit'); });
        CS.spinning = false;
        updateCaseButton();
        announce({ gifts: r.gifts, paid: r.gifts.reduce(function (s2, g) { return s2 + g.price; }, 0), value: 1 }, 'Из кейса');
      }, 4700 + (r.gifts.length - 1) * 250);
    }).catch(function (err) {
      CS.spinning = false;
      updateCaseButton();
      fail(err);
    });
  };

  function renderAll() {
    renderHistory();
    renderInventory();
    renderWithdrawals();
    renderPlinko();
    renderCases();
    renderUpgrade();
    renderSlots();
  }

  // -------------------------------------------------------------------------
  // Crash — one shared round, driven by the server clock
  // -------------------------------------------------------------------------
  var C = { round: null, offset: 0, pollT: 0, busy: false, announced: {} };
  var ccv = $('#crash-cv');
  var cx = ccv.getContext('2d');

  function srvNow() { return Date.now() + C.offset; }

  function crashResize() {
    var r = ccv.getBoundingClientRect();
    if (!r.width) return;
    var d = window.devicePixelRatio || 1;
    ccv.width = r.width * d;
    ccv.height = r.height * d;
    cx.setTransform(d, 0, 0, d, 0, 0);
    drawCrash();
  }

  function crashMult() {
    var r = C.round;
    if (!r) return 1;
    if (r.phase === 'crashed') return r.point;
    if (r.phase !== 'flying') return 1;
    return Math.floor(Math.exp(r.k * Math.max(0, srvNow() - r.flyAt)) * 100) / 100;
  }

  function drawCrash() {
    var w = ccv.clientWidth;
    var h = ccv.clientHeight;
    var r = C.round;
    if (!w) return;
    cx.clearRect(0, 0, w, h);
    var k = r ? r.k : 0.00012;
    var t = !r || r.phase === 'betting' ? 0 : r.phase === 'crashed' ? Math.log(r.point) / k : Math.max(0, srvNow() - r.flyAt);
    var m = Math.exp(k * t);
    var maxT = Math.max(8000, t * 1.15);
    var maxM = Math.max(2, m * 1.2);
    var pl = 46, pb = 30, pr = 18, pt = 18;
    var X2 = function (v) { return pl + (v / maxT) * (w - pl - pr); };
    var Y = function (v) { return h - pb - ((v - 1) / (maxM - 1)) * (h - pb - pt); };
    cx.font = '500 11px ' + K.cssVar('--mono');
    cx.fillStyle = K.cssVar('--canvas-text');
    cx.strokeStyle = K.cssVar('--canvas-grid');
    cx.lineWidth = 1;
    var step = maxM <= 3 ? 0.5 : maxM <= 6 ? 1 : maxM <= 15 ? 2 : Math.ceil(maxM / 6);
    for (var v = 1; v <= maxM; v += step) {
      var y = Y(v);
      cx.beginPath(); cx.moveTo(pl, y); cx.lineTo(w - pr, y); cx.stroke();
      cx.fillText('×' + v.toFixed(1), 6, y + 4);
    }
    var ts = maxT > 30000 ? 10 : maxT > 15000 ? 5 : 2;
    for (var s2 = 0; s2 * 1000 <= maxT; s2 += ts) cx.fillText(s2 + 'с', X2(s2 * 1000) - 6, h - 10);
    if (!t) return;
    var crashed = r.phase === 'crashed';
    var col = crashed ? K.cssVar('--loss') : K.cssVar('--gold');
    var steps = 60;
    var path = function () {
      cx.beginPath();
      cx.moveTo(X2(0), Y(1));
      for (var i = 1; i <= steps; i += 1) {
        var tt = (t * i) / steps;
        cx.lineTo(X2(tt), Y(Math.exp(k * tt)));
      }
    };
    path();
    cx.lineTo(X2(t), Y(1));
    cx.closePath();
    cx.globalAlpha = 0.14;
    cx.fillStyle = col;
    cx.fill();
    cx.globalAlpha = 1;
    path();
    cx.strokeStyle = col;
    cx.lineWidth = 4;
    cx.lineJoin = 'round';
    cx.stroke();
    // Players who cashed out: dots on the curve where they left.
    (r.bets || []).forEach(function (b) {
      if (!b.cashedAt) return;
      var bt = Math.log(b.cashedAt) / k;
      if (bt > t) return;
      cx.fillStyle = K.cssVar('--win');
      cx.beginPath(); cx.arc(X2(bt), Y(b.cashedAt), 4.5, 0, 7); cx.fill();
    });
    cx.fillStyle = crashed ? K.cssVar('--loss') : K.cssVar('--text');
    cx.beginPath(); cx.arc(X2(t), Y(m), 7, 0, 7); cx.fill();
  }

  function crashRender() {
    var r = C.round;
    if (!r) return;
    var me = r.me;
    var m = crashMult();
    var big = $('#crash-big');
    big.classList.toggle('crashed', r.phase === 'crashed');
    big.classList.toggle('cashed', Boolean(me && me.status === 'won'));
    var go = $('#crash-go');
    var phase = $('#crash-phase');
    if (r.phase === 'betting') {
      var left = Math.max(0, (r.flyAt - srvNow()) / 1000);
      $('#crash-m').textContent = left.toFixed(1) + ' c';
      $('#crash-msg').textContent = me ? 'Ставка принята · ждём взлёта' : 'Приём ставок';
      phase.textContent = 'Раунд #' + r.n + ' · ставки до взлёта';
    } else if (r.phase === 'flying') {
      $('#crash-m').textContent = '×' + m.toFixed(2);
      $('#crash-msg').textContent = me && me.status === 'won' ? 'Вы забрали ×' + me.cashedAt.toFixed(2) : 'Ракета в полёте';
      phase.textContent = 'Раунд #' + r.n + ' · в полёте';
    } else {
      $('#crash-m').textContent = '×' + r.point.toFixed(2);
      var next = Math.max(0, ((r.nextAt || srvNow()) - srvNow()) / 1000);
      $('#crash-msg').textContent = (me && me.status === 'won' ? 'Вы забрали ×' + me.cashedAt.toFixed(2) + ' · ' : '')
        + 'Улетела · следующий раунд через ' + next.toFixed(0) + ' c';
      phase.textContent = 'Раунд #' + r.n + ' · завершён';
    }

    var locked = Boolean(me) || r.phase !== 'betting';
    applyStakeUI('crash', locked);
    $('#crash-auto').disabled = locked;
    go.classList.remove('cash');
    if (r.phase === 'betting' && !me) {
      go.disabled = C.busy;
      go.textContent = 'Поставить';
    } else if (r.phase === 'betting' && me) {
      go.disabled = C.busy;
      go.textContent = 'Отменить ставку';
    } else if (r.phase === 'flying' && me && me.status === 'active') {
      go.disabled = C.busy;
      go.classList.add('cash');
      go.textContent = 'Забрать ' + fmt(me.bet * m) + ' nights';
    } else {
      go.disabled = true;
      go.textContent = me && me.status === 'won' ? 'Выигрыш получен' : 'Ждите следующий раунд';
    }

    $('#crash-s-bet').textContent = me ? fmt(me.bet) + ' nights' : '—';
    $('#crash-s-win').textContent = me && me.status === 'won' ? fmt(me.paid) + ' nights'
      : me && me.status === 'lost' ? '−' + fmt(me.bet) : '—';

    $('#crash-count').textContent = r.bets.length;
    $('#crash-bets').innerHTML = r.bets.length ? r.bets.map(function (b) {
      var mine = me && b.login === me.login;
      var v = b.status === 'won' ? '×' + b.cashedAt.toFixed(2) + ' · ' + fmt(b.paid) + ' nights'
        : b.status === 'lost' ? '−' + fmt(b.bet) + ' nights' : fmt(b.bet) + ' nights';
      return '<div class="cb-row ' + b.status + (mine ? ' me' : '') + '">' + (b.top ? '<div class="thumb">' + K.giftArt(b.top) + '</div>' : '')
        + '<span class="nm">' + esc(b.name) + (b.gifts > 1 ? ' <span class="muted">· ' + b.gifts + ' шт.</span>' : '') + '</span>'
        + '<span class="v">' + v + '</span></div>';
    }).join('') : '<p class="empty" style="padding:6px 2px">Пока никто не поставил</p>';
    $('#crash-pills').innerHTML = (r.history || []).slice(0, 12).map(function (v) {
      return '<span class="pill ' + (v < 2 ? 'lo' : v < 10 ? 'mid' : 'hi') + '">×' + v.toFixed(2) + '</span>';
    }).join('');
    $('#crash-fair').textContent = r.phase === 'crashed'
      ? 'Проверка честности: sha256(' + r.point + ':' + r.salt + ') = ' + r.hash
      : 'Хеш раунда: ' + r.hash + ' — точка краха раскроется после раунда';
  }

  function crashApply(r) {
    C.offset = r.now - Date.now();
    var prev = C.round;
    C.round = r;
    if (r.me && r.me.status === 'won' && r.me.result && !C.announced[r.id]) {
      C.announced[r.id] = true;
      announce(r.me.result, 'Crash ×' + r.me.cashedAt.toFixed(2));
    }
    if (prev && prev.id !== r.id && prev.me) refreshSoon();
    crashRender();
  }

  function crashPoll() {
    clearTimeout(C.pollT);
    var active = S.tab === 'crash' && !document.hidden;
    // With the WebSocket connected, the server announces every change and the
    // flight is drawn locally, so polling is only a slow safety net.
    var every = !active ? 5000 : C.live ? 2000 : 500;
    K.api('/casino/crash').then(function (d) { crashApply(d.round); }).catch(function () { /* next poll */ })
      .then(function () { C.pollT = setTimeout(crashPoll, every); });
  }

  (function crashFrame() {
    if (C.round && S.tab === 'crash') {
      drawCrash();
      crashRender();
    }
    requestAnimationFrame(crashFrame);
  })();

  $('#crash-go').onclick = function () {
    var r = C.round;
    if (!r || C.busy) return;
    var me = r.me;
    var req;
    if (r.phase === 'betting' && !me) {
      var st = readStake('crash');
      if (!st) return;
      req = K.api('/casino/crash/bet', Object.assign({ auto: $('#crash-auto').value }, st.body))
        .then(function (d) { consumeStake(st); return d; });
    } else if (r.phase === 'betting' && me) {
      req = K.api('/casino/crash/cancel', {}).then(function (d) { refreshSoon(); return d; });
    } else if (r.phase === 'flying' && me && me.status === 'active') {
      req = K.api('/casino/crash/cashout', {});
    } else return;
    C.busy = true;
    crashRender();
    req.then(function (d) { crashApply(d.round); }).catch(fail).then(function () { C.busy = false; crashRender(); });
  };

  // -------------------------------------------------------------------------
  // Live wins strip and records
  // -------------------------------------------------------------------------
  var L = { period: 'day', data: null };

  function recCard(kind, e) {
    var title = kind === 'win' ? 'Самый большой выигрыш' : 'Самый большой проигрыш';
    if (!e) return '<div class="rec ' + kind + '"><div><div class="lbl">' + title + '</div><div class="meta">Пока нет</div></div></div>';
    var gift = kind === 'win' ? e.top : e.stakeTop;
    var game = GAME_NAME[e.game] || e.game;
    var amt = kind === 'win' ? '+' + fmt(e.paid) + ' nights' : '−' + fmt(e.loss) + ' nights';
    var what = kind === 'win'
      ? (e.top ? esc(e.top.title || e.top.name) + (e.gifts > 1 ? ' и ещё ' + (e.gifts - 1) : '') : '')
      : (e.stakeTop ? 'ставка: ' + esc(e.stakeTop.title || e.stakeTop.name) : e.caseName ? 'кейс «' + esc(e.caseName) + '»' : '');
    return '<div class="rec ' + kind + '">' + (gift ? '<div class="thumb">' + K.giftArt(gift) + '</div>' : '')
      + '<div style="min-width:0"><div class="lbl">' + title + '</div><div class="amt">' + amt + '</div>'
      + '<div><span class="who">' + esc(e.name || e.login) + '</span> <span class="muted">@' + esc(e.login) + '</span></div>'
      + '<div class="meta">' + game + (e.mult ? ' · ×' + Number(e.mult).toFixed(2) : '') + (what ? ' · ' + what : '')
      + ' · ' + K.timeAgo(e.at) + '</div></div></div>';
  }

  function renderLive() {
    var d = L.data;
    if (!d) return;
    var rec = d.records[L.period];
    $('#records').innerHTML = recCard('win', rec.win) + recCard('loss', rec.loss);
    $('#live-strip').innerHTML = d.feed.length ? d.feed.map(function (e) {
      var slotWin = !e.top && e.game === 'slots';
      return '<div class="live-item">' + (e.top ? '<div class="thumb">' + K.giftArt(e.top) + '</div>'
        : slotWin ? '<div class="thumb"><div class="g-art g-plain"><img src="' + giftImg('Plush Pepe') + '" alt=""></div></div>' : '')
        + '<div><b>' + esc(e.top ? (e.top.title || e.top.name) : slotWin ? 'Gift Bonanza' : 'Подарок') + '</b><small>' + esc(e.name || e.login)
        + ' · ' + (GAME_NAME[e.game] || e.game) + (e.mult ? ' ×' + Number(e.mult).toFixed(2) : '') + '</small></div>'
        + '<span class="amt">+' + fmt(e.paid) + '</span></div>';
    }).join('') : '<span class="live-empty">Здесь появятся выигрыши игроков</span>';
  }

  function livePoll() {
    K.api('/casino/live').then(function (d) { L.data = d; renderLive(); }).catch(function () { /* retry */ })
      .then(function () { setTimeout(livePoll, document.hidden ? 15000 : 4000); });
  }
  seg('rec-period', function (v) { L.period = v; renderLive(); });

  // -------------------------------------------------------------------------
  // Mines
  // -------------------------------------------------------------------------
  var M = { game: null, busy: false };
  var msel = $('#mines-n');
  // The lowest mine count comes from the casino settings (7 by default).
  function fillMinesSelect() {
    var min = Math.min(24, Math.max(1, Number(S.settings && S.settings.minMines) || 7));
    var keep = Number(msel.value) || min;
    if (msel.dataset.min === String(min)) return;
    msel.dataset.min = String(min);
    msel.innerHTML = '';
    for (var i = min; i <= 24; i += 1) msel.add(new Option(i, i, i === Math.max(keep, min), i === Math.max(keep, min)));
  }
  fillMinesSelect();
  var board = $('#mines-board');
  var GEM = '<svg viewBox="0 0 24 24"><path d="M12 2l8 7-8 13-8-13z" fill="#2EE59D"/><path d="M4 9h16L12 22z" fill="#1FB87A"/><path d="M8 9l4-7 4 7z" fill="#8BFFD0"/></svg>';
  var BOMB = '<svg viewBox="0 0 24 24"><circle cx="11" cy="13" r="8" fill="#FF4F6D"/><circle cx="8.5" cy="10.5" r="2" fill="#ffc2cc"/><path d="M16 6l3-3" stroke="#FFC23D" stroke-width="2.4" stroke-linecap="round"/></svg>';
  var tiles = [];
  for (var t = 0; t < 25; t += 1) {
    var b = document.createElement('button');
    b.className = 'tile';
    b.disabled = true;
    b.setAttribute('aria-label', 'Клетка ' + (t + 1));
    b.dataset.cell = t;
    board.appendChild(b);
    tiles.push(b);
  }

  function minesUI() {
    var g = M.game;
    var running = g && g.status === 'running';
    $('#mines-cur').textContent = '×' + (g ? g.mult : 1).toFixed(2);
    $('#mines-next').textContent = g && g.nextMult ? '×' + g.nextMult.toFixed(2) : '—';
    var go = $('#mines-go');
    if (running) {
      go.classList.add('cash');
      go.disabled = !g.opened.length || M.busy;
      go.textContent = g.opened.length ? 'Забрать ' + fmt(g.bet * g.mult) + ' nights' : 'Откройте клетку';
    } else {
      go.classList.remove('cash');
      go.disabled = M.busy;
      go.textContent = 'Начать игру';
    }
    msel.disabled = running;
    applyStakeUI('mines', running);
  }

  function minesBoard(g) {
    tiles.forEach(function (tile, idx) {
      tile.className = 'tile';
      tile.innerHTML = '';
      var open = g && g.opened.indexOf(idx) !== -1;
      if (open) { tile.classList.add('open'); tile.innerHTML = GEM; }
      tile.disabled = !(g && g.status === 'running') || open;
    });
  }

  function minesEnd(res) {
    tiles.forEach(function (tile, idx) {
      tile.disabled = true;
      if (tile.classList.contains('open')) return;
      tile.classList.add('open', 'ghost');
      tile.innerHTML = res.bombs && res.bombs.indexOf(idx) !== -1 ? BOMB : GEM;
    });
  }

  board.addEventListener('click', function (e) {
    var tile = e.target.closest('.tile');
    if (!tile || tile.disabled || M.busy || !M.game || M.game.status !== 'running') return;
    var cell = Number(tile.dataset.cell);
    M.busy = true;
    tile.disabled = true;
    K.api('/casino/mines/reveal', { cell: cell }).then(function (d) {
      var r = d.result;
      M.game = r;
      tile.classList.add('open', 'pop');
      if (r.safe) {
        tile.innerHTML = GEM;
      } else {
        tile.classList.add('boom');
        tile.innerHTML = BOMB;
        K.toast('Мина! Ставка сгорела', 'l');
      }
      if (r.status !== 'running') {
        minesEnd(r);
        if (r.status === 'won') announce(r); else refreshSoon();
      }
      syncUser(d.user);
    }).catch(function (err) { tile.disabled = false; fail(err); })
      .then(function () { M.busy = false; minesUI(); });
  });

  $('#mines-go').onclick = function () {
    if (M.busy) return;
    if (M.game && M.game.status === 'running') {
      M.busy = true;
      minesUI();
      K.api('/casino/mines/cashout', {}).then(function (d) {
        M.game = d.result;
        minesEnd(d.result);
        syncUser(d.user);
        announce(d.result);
      }).catch(fail).then(function () { M.busy = false; minesUI(); });
      return;
    }
    var st = readStake('mines');
    if (!st) return;
    M.busy = true;
    minesUI();
    K.api('/casino/mines/start', Object.assign({ mines: msel.value }, st.body)).then(function (d) {
      consumeStake(st);
      M.game = d.game;
      minesBoard(d.game);
      syncUser(d.user);
    }).catch(fail).then(function () { M.busy = false; minesUI(); });
  };
  msel.onchange = minesUI;

  // -------------------------------------------------------------------------
  // Dice
  // -------------------------------------------------------------------------
  var dMode = 'over';
  var dT = $('#dice-target');

  function diceCalc() {
    var target = Number(dT.value);
    var chance = dMode === 'over' ? 100 - target : target;
    return { target: target, chance: chance, mult: Math.floor((rtp('dice', 0.93) * 100 / chance) * 100) / 100 };
  }

  function diceUI() {
    var c = diceCalc();
    $('#dice-t').textContent = (dMode === 'over' ? '> ' : '< ') + c.target;
    $('#dice-c').textContent = c.chance + '%';
    $('#dice-m').textContent = '×' + c.mult.toFixed(2);
    var W = '#2EE59D', L = '#FF4F6D';
    $('#dice-bar').style.background = dMode === 'over'
      ? 'linear-gradient(90deg,' + L + ' ' + c.target + '%,' + W + ' ' + c.target + '%)'
      : 'linear-gradient(90deg,' + W + ' ' + c.target + '%,' + L + ' ' + c.target + '%)';
  }
  dT.oninput = diceUI;
  seg('dice-mode', function (v) { dMode = v; diceUI(); });

  var rolling = false;
  $('#dice-go').onclick = function () {
    if (rolling) return;
    var st = readStake('dice');
    if (!st) return;
    var bet = st.bet;
    rolling = true;
    $('#dice-go').disabled = true;
    setPoints(shownPoints - st.cost);
    K.api('/casino/dice', Object.assign({ target: dT.value, mode: dMode }, st.body)).then(function (d) {
      consumeStake(st);
      var r = d.result;
      var el = $('#dice-roll');
      var mk = $('#dice-marker');
      el.className = 'roll';
      mk.hidden = false;
      mk.className = 'marker';
      mk.style.left = r.roll + '%';
      var n = 0;
      var iv = setInterval(function () {
        el.textContent = (Math.random() * 100).toFixed(2);
        n += 1;
        if (n < 8) return;
        clearInterval(iv);
        el.textContent = r.roll.toFixed(2);
        el.classList.add(r.win ? 'w' : 'l');
        mk.textContent = r.roll.toFixed(2);
        mk.classList.add(r.win ? 'w' : 'l');
        $('#dice-last').textContent = r.roll.toFixed(2);
        $('#dice-profit').textContent = r.win ? '×' + r.mult.toFixed(2) : '−' + fmt(bet);
        syncUser(d.user);
        if (r.win) announce(r); else refreshSoon();
        rolling = false;
        $('#dice-go').disabled = false;
      }, 45);
    }).catch(function (err) {
      setPoints(S.user.points);
      rolling = false;
      $('#dice-go').disabled = false;
      fail(err);
    });
  };

  // -------------------------------------------------------------------------
  // Plinko
  // -------------------------------------------------------------------------
  var ROWS = 12;
  var risk = 'low';
  var balls = [];
  var hits = new Array(13).fill(0);
  var pcv = $('#plinko-cv');
  var px = pcv.getContext('2d');
  var G = {};
  var pRAF = 0;
  var latestPoints = null;

  function plinkoResize() {
    var w = pcv.parentElement.clientWidth;
    if (!w) return;
    var h = Math.min(w * 0.92, 600);
    var d = window.devicePixelRatio || 1;
    pcv.width = w * d;
    pcv.height = h * d;
    pcv.style.height = h + 'px';
    px.setTransform(d, 0, 0, d, 0, 0);
    var sx = w / 15;
    var top = h * 0.06;
    var bh = Math.max(26, sx * 0.75);
    var sy = (h - top - bh - 18) / ROWS;
    G = { w: w, h: h, sx: sx, sy: sy, top: top, bh: bh, by: top + ROWS * sy + 4 };
    drawPlinko();
  }
  var pinY = function (row) { return G.top + row * G.sy; };

  function bucketColor(v) {
    return v >= 10 ? '#f91880' : v >= 3 ? '#fb7a3c' : v >= 1.5 ? '#f59e0b' : v >= 1 ? '#71767b' : '#2f3336';
  }

  function rr(x, y, w, h, r) {
    px.beginPath();
    px.moveTo(x + r, y);
    px.arcTo(x + w, y, x + w, y + h, r);
    px.arcTo(x + w, y + h, x, y + h, r);
    px.arcTo(x, y + h, x, y, r);
    px.arcTo(x, y, x + w, y, r);
    px.closePath();
  }

  function drawPlinko() {
    if (!G.w) return;
    px.clearRect(0, 0, G.w, G.h);
    px.fillStyle = K.cssVar('--pin');
    for (var row = 0; row < ROWS; row += 1) {
      for (var j = 0; j < row + 3; j += 1) {
        px.beginPath();
        px.arc(G.w / 2 + (j - (row + 2) / 2) * G.sx, pinY(row), Math.max(2.2, G.sx * 0.09), 0, 7);
        px.fill();
      }
    }
    var mults = S.plinko[risk] || [];
    var bw = G.sx * 0.9;
    px.textAlign = 'center';
    px.textBaseline = 'middle';
    px.font = '700 ' + Math.max(9, Math.min(13, G.sx * 0.28)) + 'px "JetBrains Mono",monospace';
    mults.forEach(function (v, k) {
      var x = G.w / 2 + (k - 6) * G.sx;
      var lift = hits[k] > 0 ? -5 : 0;
      px.fillStyle = bucketColor(v);
      px.globalAlpha = hits[k] > 0 ? 1 : 0.85;
      rr(x - bw / 2, G.by + lift, bw, G.bh, 6);
      px.fill();
      px.globalAlpha = 1;
      px.fillStyle = v >= 1.5 && v < 10 ? '#140c00' : '#fff';
      px.fillText(v + '×', x, G.by + lift + G.bh / 2 + 1);
    });
    balls.forEach(function (ball) {
      px.fillStyle = '#FFC23D';
      px.shadowColor = '#FFC23D';
      px.shadowBlur = 12;
      px.beginPath();
      px.arc(ball.x, ball.y, Math.max(4, G.sx * 0.2), 0, 7);
      px.fill();
      px.shadowBlur = 0;
    });
  }

  function renderPlinko() { drawPlinko(); }

  function node(k, R) {
    return k < ROWS ? [G.w / 2 + (R - k / 2) * G.sx, pinY(k)] : [G.w / 2 + (R - 6) * G.sx, G.by + G.bh * 0.3];
  }

  function plinkoLoop(now) {
    for (var i = balls.length - 1; i >= 0; i -= 1) {
      var ball = balls[i];
      var el = (now - ball.t0) / 110;
      var k = Math.floor(el);
      var p = el - k;
      if (k >= ROWS) {
        balls.splice(i, 1);
        plinkoLand(ball);
        continue;
      }
      var Rk = 0;
      for (var s = 0; s < k; s += 1) Rk += ball.path[s];
      var a = node(k, Rk);
      var b = node(k + 1, Rk + ball.path[k]);
      ball.x = a[0] + (b[0] - a[0]) * p;
      ball.y = a[1] + (b[1] - a[1]) * p * p - Math.sin(Math.PI * p) * G.sy * 0.25 - G.sx * 0.18;
    }
    drawPlinko();
    $('#plinko-fly').textContent = balls.length;
    pRAF = balls.length || hits.some(Boolean) ? requestAnimationFrame(plinkoLoop) : 0;
  }

  function plinkoLand(ball) {
    var r = ball.result;
    plinkoInFlight -= 1;
    setPoints(shownPoints + (r.change || 0));
    if (!plinkoInFlight && latestPoints != null) setPoints(latestPoints);
    $('#plinko-last').textContent = '×' + r.mult;
    hits[r.bucket] += 1;
    setTimeout(function () {
      hits[r.bucket] -= 1;
      if (!pRAF) pRAF = requestAnimationFrame(plinkoLoop);
    }, 220);
    if (r.value > 0) announce(r);
  }

  $('#plinko-go').onclick = function () {
    if (balls.length >= 15) return K.toast('Подождите, пока шарики долетят', 'l');
    var st = readStake('plinko');
    if (!st) return;
    plinkoInFlight += 1;
    setPoints(shownPoints - st.cost);
    K.api('/casino/plinko', Object.assign({ risk: risk }, st.body)).then(function (d) {
      consumeStake(st);
      latestPoints = d.user.points;
      S.user = d.user;
      balls.push({ result: d.result, path: d.result.path, t0: performance.now(), x: G.w / 2, y: 0 });
      if (!pRAF) pRAF = requestAnimationFrame(plinkoLoop);
    }).catch(function (err) {
      plinkoInFlight -= 1;
      setPoints(shownPoints + st.cost);
      fail(err);
    });
  };
  seg('plinko-risk', function (v) { risk = v; drawPlinko(); });

  // -------------------------------------------------------------------------
  // Slot «Gift Bonanza»: the server settles the whole round (free spins too),
  // this replays it — tumbles, orbs, overlays — and moves the slot bank.
  // -------------------------------------------------------------------------
  var SL = {
    cfg: null, bets: [], betIdx: 0, bank: 0, shown: 0, busy: false, autoPick: 0, autoLeft: 0,
    grid: null, meta: {}, built: false, meter: 0,
  };
  var slBoard = $('#sl-board');
  var fmt2 = (function () {
    var f = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
    return function (n) { return f.format(Math.floor((Number(n) || 0) * 100) / 100); };
  })();

  var SL_IDLE = window.matchMedia && window.matchMedia('(hover: hover)').matches ? 'Пробел — крутить' : 'Готов к вращению';

  function giftImg(gift) {
    return 'https://api.changes.tg/original/' + encodeURIComponent(gift) + '.png?size=256';
  }
  function slTurbo() { return $('#sl-turbo').checked; }
  function T(ms) { return slTurbo() ? Math.round(ms * 0.45) : ms; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function slOwner() { return !!(S.user && S.user.role === 'owner'); }
  function slBet() { return (slOwner() && SL.customBet > 0) ? SL.customBet : (SL.bets[SL.betIdx] || 0); }
  function slAnte() { return $('#sl-ante').checked; }
  function slCost(mode) {
    var b = slBet();
    return Math.floor(b * (mode === 'buy' ? SL.cfg.buyCost : mode === 'ante' ? SL.cfg.anteCost : 1) * 100) / 100;
  }
  function orbTier(v) { return v >= 50 ? 5 : v >= 15 ? 4 : v >= 8 ? 3 : v >= 4 ? 2 : 1; }

  function cellEl(sym) {
    var el = document.createElement('div');
    el.className = 'sl-cell';
    el.dataset.s = sym;
    if (sym.charAt(0) === 'x') {
      var v = Number(sym.slice(1));
      el.className += ' orb';
      el.dataset.t = orbTier(v);
      el.innerHTML = '<i></i><b>×' + v + '</b>';
      return el;
    }
    var m = SL.meta[sym];
    if (!m) return el;
    if (sym === SL.cfg.scatter.key) el.className += ' sc';
    el.style.setProperty('--c', m.color);
    el.innerHTML = '<img src="' + esc(giftImg(m.gift)) + '" alt="' + esc(m.name) + '" draggable="false">';
    return el;
  }

  function slColumns() {
    return Array.prototype.slice.call(slBoard.children);
  }

  /** Draws a screen at once, no animation. */
  function slPaint(grid) {
    var rows = SL.cfg.rows;
    slBoard.innerHTML = '';
    for (var c = 0; c < SL.cfg.cols; c += 1) {
      var col = document.createElement('div');
      col.className = 'sl-col';
      for (var r = 0; r < rows; r += 1) col.appendChild(cellEl(grid[c * rows + r]));
      slBoard.appendChild(col);
    }
    SL.grid = grid.slice();
  }

  function idleGrid() {
    var keys = SL.cfg.symbols.map(function (s) { return s.key; });
    var g = [];
    for (var i = 0; i < SL.cfg.cols * SL.cfg.rows; i += 1) g.push(keys[Math.floor(Math.random() * keys.length)]);
    return g;
  }

  function cellH() {
    var any = slBoard.querySelector('.sl-cell');
    var gap = parseFloat(getComputedStyle(slBoard).rowGap) || 6;
    return (any ? any.getBoundingClientRect().height : 80) + gap;
  }

  /** The old screen falls out, the new one drops in column by column. */
  function slDrop(grid) {
    var rows = SL.cfg.rows;
    var h = cellH();
    var out = T(230);
    slColumns().forEach(function (col, c) {
      Array.prototype.forEach.call(col.children, function (el) {
        el.style.transition = 'transform ' + out + 'ms cubic-bezier(.5,0,.9,.5) ' + T(c * 35) + 'ms, opacity ' + out + 'ms ' + T(c * 35) + 'ms';
        el.style.transform = 'translateY(' + (h * rows) + 'px)';
        el.style.opacity = '0';
      });
    });
    return wait(out + T(35 * SL.cfg.cols)).then(function () {
      slPaint(grid);
      var cols = slColumns();
      cols.forEach(function (col) {
        Array.prototype.forEach.call(col.children, function (el) {
          el.style.transition = 'none';
          el.style.transform = 'translateY(' + (-h * (rows + 0.3)) + 'px)';
        });
      });
      void slBoard.offsetHeight;
      var dur = T(420);
      cols.forEach(function (col, c) {
        Array.prototype.forEach.call(col.children, function (el, r) {
          el.style.transition = 'transform ' + dur + 'ms cubic-bezier(.25,1.25,.5,1) ' + T(c * 55 + (rows - 1 - r) * 22) + 'ms';
          el.style.transform = '';
        });
      });
      return wait(dur + T(SL.cfg.cols * 55 + rows * 22));
    });
  }

  function slChip(html, cls) {
    var el = document.createElement('div');
    el.className = 'sl-chip' + (cls ? ' ' + cls : '');
    el.innerHTML = html;
    $('#sl-pop').appendChild(el);
    setTimeout(function () { el.remove(); }, 1000);
  }

  function slMeter(v, won) {
    SL.meter = v;
    $('#sl-win').textContent = fmt2(v) + ' nights';
    $('#sl-win').parentElement.classList.toggle('w', Boolean(won) && v > 0);
  }

  /** One tumble: winners glow, burst, the rest fall and new cells drop in. */
  function slTumble(step, bet) {
    var rows = SL.cfg.rows;
    var cols = slColumns();
    var cellsNow = [];
    cols.forEach(function (col) { Array.prototype.forEach.call(col.children, function (el) { cellsNow.push(el); }); });
    step.burst.forEach(function (i) { if (cellsNow[i]) cellsNow[i].classList.add('win'); });
    var names = step.wins.map(function (w) { return (SL.meta[w.sym] ? SL.meta[w.sym].name : w.sym) + ' ×' + w.count; }).join(' · ');
    slChip('+' + fmt2(step.win * bet) + '<small>' + esc(names) + '</small>');
    return wait(T(620)).then(function () {
      step.burst.forEach(function (i) { if (cellsNow[i]) { cellsNow[i].classList.remove('win'); cellsNow[i].classList.add('burst'); } });
      return wait(T(300));
    }).then(function () {
      var h = cellH();
      var dur = T(360);
      var moves = [];
      cols.forEach(function (col, c) {
        var before = new Map();
        var survivors = [];
        for (var r = 0; r < rows; r += 1) {
          var el = cellsNow[c * rows + r];
          if (step.burst.indexOf(c * rows + r) !== -1) { el.remove(); continue; }
          before.set(el, el.getBoundingClientRect().top);
          survivors.push(el);
        }
        var fresh = step.drops[c].map(cellEl);
        for (var k = fresh.length - 1; k >= 0; k -= 1) col.insertBefore(fresh[k], col.firstChild);
        survivors.forEach(function (el2) {
          var dy = before.get(el2) - el2.getBoundingClientRect().top;
          if (dy) { el2.style.transition = 'none'; el2.style.transform = 'translateY(' + dy + 'px)'; moves.push(el2); }
        });
        fresh.forEach(function (el3) {
          el3.style.transition = 'none';
          el3.style.transform = 'translateY(' + (-h * (fresh.length + 0.2)) + 'px)';
          moves.push(el3);
        });
        // Keep the model in step with the DOM.
        var next = step.drops[c].concat(survivors.map(function (e) { return e.dataset.s; }));
        for (var r2 = 0; r2 < rows; r2 += 1) SL.grid[c * rows + r2] = next[r2];
      });
      void slBoard.offsetHeight;
      moves.forEach(function (el4) {
        el4.style.transition = 'transform ' + dur + 'ms cubic-bezier(.3,1.3,.55,1)';
        el4.style.transform = '';
      });
      return wait(dur + 40);
    });
  }

  /** Replays one spin; resolves with its win in nights. */
  function slPlaySpin(sp, bet, free, base) {
    var won = 0;
    var chain = slDrop(sp.grid);
    sp.steps.forEach(function (step) {
      chain = chain.then(function () { return slTumble(step, bet); }).then(function () {
        won += step.win * bet;
        slMeter(base + won, true);
      });
    });
    return chain.then(function () {
      var hot = sp.scatters >= (free ? SL.cfg.retrigger.scatters : 4);
      if (hot) {
        slBoard.querySelectorAll('.sl-cell.sc').forEach(function (el) { el.classList.add('hot'); });
      }
      var p = Promise.resolve();
      if (free && sp.multSum > 0) {
        p = p.then(function () {
          slBoard.querySelectorAll('.sl-cell.orb').forEach(function (el) { el.classList.add('fire'); });
          slChip('×' + sp.multSum, 'mult');
          return wait(T(900));
        }).then(function () {
          won = sp.lineWin * sp.multSum * bet;
          slChip('+' + fmt2(won));
          slMeter(base + won, true);
          return wait(T(700));
        });
      }
      if (sp.scatterWin > 0) {
        p = p.then(function () {
          won += sp.scatterWin * bet;
          slChip('+' + fmt2(sp.scatterWin * bet) + '<small>' + sp.scatters + ' × ' + esc(SL.cfg.scatter.name) + '</small>');
          slMeter(base + won, true);
          return wait(T(900));
        });
      } else if (hot) p = p.then(function () { return wait(T(700)); });
      return p.then(function () { return sp.win * bet; });
    });
  }

  /** A modal card over the reels; resolves on click or after `ms`. */
  function slOverlay(html, ms) {
    var ovl = $('#sl-ovl');
    ovl.innerHTML = html + '<button type="button" class="btn-gold">Продолжить</button>';
    ovl.hidden = false;
    return new Promise(function (resolve) {
      var done = false;
      var close = function () {
        if (done) return;
        done = true;
        ovl.hidden = true;
        ovl.innerHTML = '';
        resolve();
      };
      ovl.querySelector('button').onclick = close;
      setTimeout(close, ms);
    });
  }

  function countUp(el, to, ms) {
    var t0 = performance.now();
    (function step(now) {
      var k = Math.min(1, (now - t0) / ms);
      el.textContent = fmt2(to * (1 - Math.pow(1 - k, 3))) + ' nights';
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  }

  function slFsLabel(n, of) {
    $('#sl-fs').hidden = false;
    $('#sl-fs-n').textContent = n + ' / ' + of;
  }

  function slRound(d) {
    var bet = d.bet;
    var total = 0;
    slMeter(0, false);
    $('#sl-phase').textContent = d.mode === 'buy' ? 'Покупка бонуса' : 'Вращение';
    return slPlaySpin(d.base, bet, false, 0).then(function (w) {
      total = Math.min(d.win, w);
      if (!d.free) return null;
      var awarded = SL.cfg.freeSpins;
      var stage = $('#sl-stage');
      return slOverlay('<h3>Бонус!</h3><div class="big">' + awarded + ' фриспинов</div><p>Сферы-множители умножают выигрыш каскада</p>', T(2600))
        .then(function () {
          stage.classList.add('fs');
          $('#sl-phase').textContent = 'Бесплатные вращения';
          var chain = Promise.resolve();
          d.free.spins.forEach(function (sp, i) {
            chain = chain.then(function () {
              slFsLabel(i + 1, awarded);
              return slPlaySpin(sp, bet, true, total);
            }).then(function (w2) {
              total = Math.min(d.win, total + w2);
              slMeter(total, true);
              if (sp.retrigger) {
                awarded += sp.retrigger;
                slFsLabel(i + 1, awarded);
                slChip('+' + sp.retrigger + ' фриспинов', 'mult');
                return wait(T(1000));
              }
              return wait(T(250));
            });
          });
          return chain;
        }).then(function () {
          return slOverlay('<h3>Бонус завершён</h3><div class="big" id="sl-ovl-sum">0 nights</div><p>'
            + d.free.spins.length + ' фриспинов' + (d.capped ? ' · достигнут максимальный выигрыш ×' + fmt(SL.cfg.maxWin) : '') + '</p>', 4200)
            .then(function () { stage.classList.remove('fs'); $('#sl-fs').hidden = true; });
        });
    }).then(function () {
      slMeter(d.win, true);
      var x = d.win / bet;
      if (x < 20 || d.free) return null;
      var title = x >= 500 ? 'Эпический выигрыш' : x >= 100 ? 'Мега выигрыш' : x >= 50 ? 'Супер выигрыш' : 'Большой выигрыш';
      return slOverlay('<h3>' + title + '</h3><div class="big" id="sl-ovl-sum">0 nights</div><p>×' + fmt2(x) + ' от ставки</p>', 3600);
    });
  }

  // Count-up for the summary cards: they are created by slOverlay.
  new MutationObserver(function () {
    var el = document.getElementById('sl-ovl-sum');
    if (el && !el.dataset.done) { el.dataset.done = '1'; countUp(el, SL.pendingWin || 0, 1400); }
  }).observe($('#sl-ovl'), { childList: true });

  function slRenderControls() {
    if (!SL.cfg) return;
    var busy = SL.busy;
    var ante = slAnte();
$('#sl-bet').textContent = fmt(slBet()) + ' nights';
    if (slOwner()) { var be=$('#sl-bet'); be.style.cursor='pointer'; be.title='Своя ставка (владелец)'; be.style.textDecoration='underline dotted'; }
    $('#sl-minus').disabled = busy || SL.betIdx <= 0;
    $('#sl-plus').disabled = busy || SL.betIdx >= SL.bets.length - 1;
    $('#sl-ante').disabled = busy;
    var funds = shownPoints + SL.shown;
    var cost = slCost(ante ? 'ante' : 'normal');
    var go = $('#sl-spin');
    go.classList.toggle('stop', busy && SL.autoLeft > 0);
    if (busy) {
      go.disabled = !(SL.autoLeft > 0);
      go.textContent = SL.autoLeft > 0 ? 'Стоп · осталось ' + SL.autoLeft : 'Крутится…';
    } else {
      go.disabled = funds < cost;
      go.textContent = (SL.autoPick ? 'Автоигра ×' + SL.autoPick + ' · ' : 'Крутить · ') + fmt2(cost) + ' nights';
    }
    var buy = slCost('buy');
    $('#sl-buy-cost').textContent = fmt(buy) + ' nights';
    $('#sl-buy').disabled = busy || ante || funds < buy;
    $('#sl-buy').title = ante ? 'Недоступно с «Двойным шансом»' : '';
    $('#sl-bank').textContent = fmt2(SL.shown) + ' nights';
    $('#sl-collect').disabled = busy || SL.shown <= 0;
    $('#sl-collect').textContent = SL.shown > 0 ? 'Забрать подарками · ' + fmt2(SL.shown) : 'Забрать подарками';
    document.querySelectorAll('#sl-auto button').forEach(function (b) { b.disabled = busy; });
  }

  function slPaytable() {
    if (!SL.cfg) return;
    var bet = slBet();
    var cell = function (key) { return cellEl(key).outerHTML; };
    var rows = SL.cfg.symbols.map(function (s) {
      return '<div class="pt-row">' + cell(s.key) + '<dl><span class="nm">' + esc(s.name) + '</span>'
        + '<dt>12+</dt><dd>' + fmt2(s.pays[2] * bet) + '</dd><dt>10–11</dt><dd>' + fmt2(s.pays[1] * bet) + '</dd>'
        + '<dt>8–9</dt><dd>' + fmt2(s.pays[0] * bet) + '</dd></dl></div>';
    }).join('');
    var sc = SL.cfg.scatter;
    rows += '<div class="pt-row">' + cell(sc.key) + '<dl><span class="nm">' + esc(sc.name) + ' · скаттер</span>'
      + '<dt>6</dt><dd>' + fmt2(sc.pays[6] * bet) + '</dd><dt>5</dt><dd>' + fmt2(sc.pays[5] * bet) + '</dd>'
      + '<dt>4</dt><dd>' + fmt2(sc.pays[4] * bet) + '</dd></dl></div>';
    var orbs = SL.cfg.mults.map(function (v) { return cell('x' + v); }).join('');
    var rtpv = S.settings && S.settings.rtp && S.settings.rtp.slots;
    $('#sl-paytable').innerHTML = '<p class="muted" style="margin:0">Выплаты в nights при ставке ' + fmt(bet) + ' nights.</p>'
      + '<div class="pt-grid">' + rows + '</div>'
      + '<ul class="pt-rules">'
      + '<li>' + SL.cfg.minMatch + ' и больше одинаковых подарков в любом месте экрана — выигрыш. Выигравшие подарки лопаются, сверху падают новые, и каскад продолжается, пока есть выигрыши.</li>'
      + '<li>4 и больше ' + esc(sc.name) + ' — ' + SL.cfg.freeSpins + ' фриспинов и выплата по таблице. В фриспинах ' + SL.cfg.retrigger.scatters + '+ скаттера дают ещё ' + SL.cfg.retrigger.spins + '.</li>'
      + '<li>Сферы-множители выпадают только в фриспинах. Если каскад выиграл, все сферы на экране складываются и умножают его выигрыш.</li>'
      + '<li>Двойной шанс: ставка ×' + String(SL.cfg.anteCost).replace('.', ',') + ', бонус выпадает почти вдвое чаще. Покупка бонуса — ' + SL.cfg.buyCost + ' ставок, сразу 4–6 скаттеров.</li>'
      + '<li>Максимальный выигрыш — ×' + fmt(SL.cfg.maxWin) + ' от ставки за раунд.' + (rtpv ? ' Отдача ' + (Math.round(rtpv * 1000) / 10).toString().replace('.', ',') + '%.' : '') + '</li>'
      + '</ul><div class="pt-orbs">' + orbs + '</div>';
  }

  function renderSlots() {
    var d = S.slots;
    if (!d) return;
    SL.cfg = d.config;
    SL.meta = {};
    SL.cfg.symbols.forEach(function (s) { SL.meta[s.key] = s; });
    SL.meta[SL.cfg.scatter.key] = SL.cfg.scatter;
    var keep = slBet();
    SL.bets = d.bets;
    if (keep && SL.bets.indexOf(keep) !== -1) SL.betIdx = SL.bets.indexOf(keep);
    else if (!keep) {
      try { var saved = Number(localStorage.getItem('casino_slot_bet')); if (SL.bets.indexOf(saved) !== -1) SL.betIdx = SL.bets.indexOf(saved); } catch (e) { /* no storage */ }
    }
    if (SL.betIdx >= SL.bets.length) SL.betIdx = SL.bets.length - 1;
    if (!SL.busy) { SL.bank = d.bank; SL.shown = d.bank; }
    if (!SL.built) {
      SL.built = true;
      $('#sl-phase').textContent = SL_IDLE;
      SL.cfg.symbols.concat([SL.cfg.scatter]).forEach(function (s) { new Image().src = giftImg(s.gift); });
      slPaint(idleGrid());
    }
    slPaytable();
    slRenderControls();
  }

  function slSpin(mode) {
    var cost = slCost(mode);
    if (shownPoints + SL.shown < cost) {
      SL.autoLeft = 0;
      K.toast('Недостаточно nights: нужно ' + fmt2(cost), 'l');
      return Promise.resolve(false);
    }
    SL.busy = true;
    slRenderControls();
    return K.api('/casino/slots/spin', { bet: slBet(), mode: mode }).then(function (d) {
      var r = d.result;
      syncUser(d.user);
      SL.shown = Math.max(0, SL.shown - r.fromBank);
      SL.pendingWin = r.win;
      slRenderControls();
      return slRound(r).then(function () {
        SL.bank = r.bank;
        SL.shown = r.bank;
        $('#sl-last').textContent = r.win > 0 ? '+' + fmt2(r.win) + ' · ×' + fmt2(r.mult) : '—';
        $('#sl-phase').textContent = r.win > 0 ? 'Выигрыш ' + fmt2(r.win) + ' nights' + (r.free ? ' · бонус' : '') : SL_IDLE;
        if (r.free) SL.autoLeft = 0;
        refreshSoon();
        return true;
      });
    }).catch(function (err) {
      SL.autoLeft = 0;
      fail(err);
      return false;
    }).then(function (ok) {
      SL.busy = false;
      slRenderControls();
      return ok;
    });
  }

  function slGo() {
    if (!SL.cfg) return;
    if (SL.busy) {
      if (SL.autoLeft > 0) { SL.autoLeft = 0; slRenderControls(); }
      return;
    }
    SL.autoLeft = SL.autoPick;
    var mode = slAnte() ? 'ante' : 'normal';
    (function next() {
      slSpin(mode).then(function (ok) {
        if (!ok || SL.autoLeft <= 0) { SL.autoLeft = 0; slRenderControls(); return; }
        SL.autoLeft -= 1;
        if (SL.autoLeft <= 0) { slRenderControls(); return; }
        setTimeout(next, T(250));
      });
    })();
  }

  $('#sl-spin').onclick = slGo;
  $('#sl-minus').onclick = function () { SL.customBet = 0; if (SL.betIdx > 0) { SL.betIdx -= 1; slBetChanged(); } else { slBetChanged(); } };
  $('#sl-plus').onclick = function () { SL.customBet = 0; if (SL.betIdx < SL.bets.length - 1) { SL.betIdx += 1; slBetChanged(); } else { slBetChanged(); } };
  // Owners can tap the bet to enter any amount. Delegated so it works no
  // matter when the slot UI is rendered.
  document.addEventListener('click', function (e) {
    var hit = e.target.closest && e.target.closest('#sl-bet');
    if (!hit || !slOwner() || SL.busy) return;
    var v = window.prompt('Своя ставка (nights):', String(slBet()));
    if (v == null) return;
    var n = Math.floor(Number(v) || 0);
    if (n > 0) { SL.customBet = n; slBetChanged(); }
  });
  function slBetChanged() {
    try { localStorage.setItem('casino_slot_bet', String(slBet())); } catch (e) { /* no storage */ }
    slPaytable();
    slRenderControls();
  }
  $('#sl-ante').onchange = slRenderControls;
  seg('sl-auto', function (v) { SL.autoPick = Number(v); slRenderControls(); });
  $('#sl-buy').onclick = function () {
    if (SL.busy || slAnte()) return;
    var cost = slCost('buy');
    if (!window.confirm('Купить бонус за ' + fmt(cost) + ' nights? ' + SL.cfg.freeSpins + ' фриспинов при ставке ' + fmt(slBet()) + ' nights.')) return;
    SL.autoLeft = 0;
    slSpin('buy');
  };
  $('#sl-collect').onclick = function () {
    if (SL.busy || SL.shown <= 0) return;
    SL.busy = true;
    slRenderControls();
    K.api('/casino/slots/collect', {}).then(function (d) {
      S.inventory = d.inventory;
      syncUser(d.user);
      SL.bank = SL.shown = 0;
      renderInventory();
      announce(d.result, 'Банк слота');
    }).catch(fail).then(function () { SL.busy = false; slRenderControls(); });
  };
  document.addEventListener('keydown', function (e) {
    if (S.tab !== 'slots' || e.code !== 'Space' || e.repeat) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.isContentEditable)) return;
    e.preventDefault();
    slGo();
  });

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  window.addEventListener('resize', function () { crashResize(); plinkoResize(); });

  function showMaintenance(detail) {
    $('#app').hidden = true;
    $('#balbox').hidden = true;
    $('#maint-msg').textContent = (detail && detail.message) || 'Казино на техническом обслуживании. Скоро вернёмся!';
    $('#maint').hidden = false;
  }
  window.addEventListener('casino-maintenance', function (e) { showMaintenance(e.detail); });

  loadMe().then(function (d) {
    $('#app').hidden = false;
    $('#balbox').hidden = false;
    $('#maint-banner').hidden = !d.maintenance;
    $('#adminLink').hidden = !d.user.isAdmin;
    show((location.hash || '#crash').slice(1));
    diceUI();
    minesUI();

    // Resume a round left running in another tab or before a reload.
    if (d.game && d.game.game === 'mines') {
      M.game = d.game;
      minesBoard(d.game);
      minesUI();
    }
    crashPoll();
    livePoll();
    // Balance and gifts changed in xnight (shop, market, transfers, admin):
    // reload once no round is animating, so nothing jumps mid-game.
    K.live(function again() {
      if (plinkoInFlight || U.spinning || M.busy || SL.busy) { setTimeout(again, 1500); return; }
      loadMe().catch(function () { /* next change retries */ });
      if (X.tab === 'xnight') loadProfileGifts();
    }, function (msg) {
      // The crash round changed on the server: fetch it right away.
      if (msg.type === 'casino_crash') { C.live = true; crashPoll(); }
    });
    if (document.fonts) document.fonts.ready.then(function () { crashResize(); plinkoResize(); });
  }).catch(function (err) {
    if (err.code === 'maintenance') showMaintenance(err.data && err.data.maintenance);
    else if (err.status === 401) $('#gate').hidden = false;
    else fail(err);
  });
})();
