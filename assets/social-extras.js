/**
 * Reactions, polls, the daily bonus and trends (server: routes/extras.js).
 *
 * Posts are rendered by several templates (feed, profile, publics, post
 * page), so like assets/reposts.js this attaches to every
 * `.post-footer-actions` it sees and finds the post by id.
 */
(function () {
  'use strict';

  var esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var msg = function (t, e) { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(t, e); };
  var me = function () { try { return window.getActiveSession ? window.getActiveSession() : null; } catch (e) { return null; } };
  var myLogin = function () { var u = me(); return u && u.login ? String(u.login).toLowerCase() : ''; };
  var fmt = function (n) { return new Intl.NumberFormat('ru-RU').format(Math.floor(Number(n) || 0)); };
  var REACTIONS = ['🔥', '😂', '😍', '😮', '😢', '👏'];
  var myVotes = {};

  async function api(method, url, body) {
    var res = await fetch(url, { method: method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    var d = {};
    try { d = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
    return d;
  }

  function findPost(id) {
    try {
      var list = typeof window.getPosts === 'function' ? window.getPosts() : [];
      return list.find(function (p) { return String(p.id) === String(id); }) || null;
    } catch (e) { return null; }
  }
  function postIdOf(bar) {
    var el = bar.querySelector('[onclick*="openLikesModal("]') || bar.querySelector('[onclick*="toggleLike("]');
    if (!el) return null;
    var m = String(el.getAttribute('onclick')).match(/(?:openLikesModal|toggleLike)\('([^']+)'/);
    return m ? m[1] : null;
  }

  // ============================================================ reactions
  var SMILE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>';

  function reactionsRow(post) {
    var r = post && post.reactions && typeof post.reactions === 'object' ? post.reactions : {};
    var login = myLogin();
    var chips = REACTIONS.filter(function (e) { return Array.isArray(r[e]) && r[e].length; }).map(function (e) {
      var mine = r[e].indexOf(login) !== -1;
      return '<button type="button" class="xr-chip' + (mine ? ' is-mine' : '') + '" data-emoji="' + e + '" title="' + (mine ? 'Убрать реакцию' : 'Поставить') + '">'
        + '<span>' + e + '</span><b>' + r[e].length + '</b></button>';
    });
    return chips.join('');
  }

  function paintReactions(content, post) {
    var row = content.querySelector('.xr-row');
    if (!row) {
      row = document.createElement('div');
      row.className = 'xr-row';
      var footer = content.querySelector('.post-footer-actions');
      content.insertBefore(row, footer);
      row.addEventListener('click', function (e) {
        var chip = e.target.closest('.xr-chip');
        if (!chip) return;
        e.stopPropagation();
        react(row.dataset.postId, chip.dataset.emoji);
      });
    }
    row.dataset.postId = String(post.id);
    row.innerHTML = reactionsRow(post);
    row.style.display = row.innerHTML ? '' : 'none';
  }

  var picker = null;
  function openPicker(btn, postId) {
    closePicker();
    picker = document.createElement('div');
    picker.className = 'xr-picker';
    picker.innerHTML = REACTIONS.map(function (e) { return '<button type="button" data-emoji="' + e + '" aria-label="Реакция ' + e + '">' + e + '</button>'; }).join('');
    document.body.appendChild(picker);
    var r = btn.getBoundingClientRect();
    var w = picker.offsetWidth;
    picker.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    picker.style.top = Math.max(8, r.top - picker.offsetHeight - 8) + 'px';
    requestAnimationFrame(function () { if (picker) picker.classList.add('is-open'); });
    picker.addEventListener('click', function (e) {
      var b = e.target.closest('[data-emoji]');
      if (!b) return;
      e.stopPropagation();
      react(postId, b.dataset.emoji);
      closePicker();
    });
    setTimeout(function () { document.addEventListener('click', closePicker, { once: true }); }, 0);
  }
  function closePicker() { if (picker) { picker.remove(); picker = null; } }

  async function react(postId, emoji) {
    try {
      var d = await api('POST', '/api/posts/' + encodeURIComponent(postId) + '/react', { emoji: emoji });
      var p = findPost(postId);
      if (p) p.reactions = d.reactions;
      document.querySelectorAll('.xr-row[data-post-id="' + postId + '"]').forEach(function (row) {
        paintReactions(row.parentElement, p || { id: postId, reactions: d.reactions });
      });
    } catch (e) { msg(e.message, true); }
  }

  // ================================================================ polls
  function pollHtml(post) {
    var poll = post.poll;
    var voted = myVotes[String(post.id)];
    var showResults = voted != null;
    var total = poll.total || 0;
    var rows = poll.options.map(function (o, i) {
      var n = (poll.counts && poll.counts[i]) || 0;
      var pct = total ? Math.round((n / total) * 100) : 0;
      if (!showResults) return '<button type="button" class="xp-opt" data-i="' + i + '">' + esc(o.text) + '</button>';
      return '<div class="xp-res' + (voted === i ? ' is-mine' : '') + '"><i style="width:' + pct + '%"></i>'
        + '<span>' + esc(o.text) + (voted === i ? ' ✓' : '') + '</span><b>' + pct + '%</b></div>';
    }).join('');
    return '<div class="xp-head">Опрос</div>' + rows
      + '<div class="xp-foot">' + fmt(total) + ' ' + plural(total, 'голос', 'голоса', 'голосов') + (showResults ? '' : ' · выберите вариант') + '</div>';
  }

  function plural(n, a, b, c) {
    var m10 = n % 10;
    var m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return a;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return b;
    return c;
  }

  function paintPoll(content, post) {
    var box = content.querySelector('.xp-poll');
    if (!post.poll || !Array.isArray(post.poll.options)) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement('div');
      box.className = 'xp-poll';
      var text = content.querySelector('.post-text');
      var footer = content.querySelector('.xr-row') || content.querySelector('.post-footer-actions');
      if (text && text.nextSibling) content.insertBefore(box, text.nextSibling);
      else content.insertBefore(box, footer);
      box.addEventListener('click', function (e) {
        var opt = e.target.closest('.xp-opt');
        if (!opt) return;
        e.stopPropagation();
        vote(box.dataset.postId, Number(opt.dataset.i));
      });
    }
    box.dataset.postId = String(post.id);
    box.innerHTML = pollHtml(post);
  }

  async function vote(postId, option) {
    try {
      var d = await api('POST', '/api/posts/' + encodeURIComponent(postId) + '/vote', { option: option });
      myVotes[String(postId)] = d.mine;
      var p = findPost(postId);
      if (p) p.poll = d.poll;
      document.querySelectorAll('.xp-poll[data-post-id="' + postId + '"]').forEach(function (box) {
        paintPoll(box.parentElement, p || { id: postId, poll: d.poll });
      });
    } catch (e) { msg(e.message, true); }
  }

  // ------------------------------------------------------- composer poll
  var draftOpen = false;
  function composerBar() {
    var input = document.getElementById('tweetInput');
    var box = input && input.closest('.tweet-create-box');
    return box ? box.querySelector('.tweet-actions-bar > div') : null;
  }
  function pollEditor() { return document.getElementById('xpComposer'); }

  function ensureComposerButton() {
    var tools = composerBar();
    if (!tools || tools.querySelector('.xp-compose-btn')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'add-photo-btn xp-compose-btn';
    btn.title = 'Добавить опрос';
    btn.setAttribute('aria-label', 'Добавить опрос');
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>';
    btn.onclick = toggleDraft;
    tools.insertBefore(btn, tools.children[1] || null);
  }

  function toggleDraft() {
    draftOpen = !draftOpen;
    var ed = pollEditor();
    if (!draftOpen) { if (ed) ed.remove(); restorePlaceholder(); return; }
    var input = document.getElementById('tweetInput');
    ed = document.createElement('div');
    ed.id = 'xpComposer';
    ed.className = 'xp-composer';
    ed.innerHTML = '<div class="xp-composer-head"><b>Опрос</b><span>Вопрос — это текст поста</span><button type="button" class="xp-x" aria-label="Убрать опрос">&times;</button></div>'
      + '<div class="xp-inputs"></div><button type="button" class="xp-add">+ Вариант</button>';
    input.insertAdjacentElement('afterend', ed);
    ed.querySelector('.xp-x').onclick = toggleDraft;
    ed.querySelector('.xp-add').onclick = function () { addOption(ed); };
    addOption(ed); addOption(ed);
    input.dataset.xpPlaceholder = input.placeholder;
    if (!input.value.trim()) input.placeholder = 'Задайте вопрос…';
    ed.querySelector('input').focus();
  }

  function restorePlaceholder() {
    var input = document.getElementById('tweetInput');
    if (input && input.dataset.xpPlaceholder) input.placeholder = input.dataset.xpPlaceholder;
  }

  function addOption(ed) {
    var list = ed.querySelector('.xp-inputs');
    var n = list.children.length;
    if (n >= 6) return;
    var i = document.createElement('input');
    i.className = 'input xp-input';
    i.maxLength = 80;
    i.placeholder = 'Вариант ' + (n + 1);
    list.appendChild(i);
    ed.querySelector('.xp-add').style.display = n + 1 >= 6 ? 'none' : '';
  }

  /** Called by createPostFromTextAndImage: the poll to attach, or null. */
  function takeDraft() {
    var ed = pollEditor();
    if (!draftOpen || !ed) return null;
    var options = Array.prototype.map.call(ed.querySelectorAll('.xp-input'), function (i) { return i.value.trim(); }).filter(Boolean);
    draftOpen = false;
    ed.remove();
    restorePlaceholder();
    if (options.length < 2) { msg('Опрос не добавлен: нужно минимум два варианта', true); return null; }
    return { options: options.map(function (t) { return { text: t }; }), counts: options.map(function () { return 0; }), total: 0 };
  }

  // ============================================================ attach
  function attach(bar) {
    var id = postIdOf(bar);
    if (!id) return;
    var content = bar.parentElement;
    if (!content) return;
    var post = findPost(id) || { id: id };
    if (!bar.querySelector('.xr-btn')) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'post-action-btn xr-btn';
      btn.title = 'Реакция';
      btn.setAttribute('aria-label', 'Поставить реакцию');
      btn.innerHTML = SMILE;
      btn.addEventListener('click', function (e) { e.stopPropagation(); openPicker(btn, id); });
      var like = bar.querySelector('[onclick*="toggleLike("]');
      var anchor = like && like.closest('.post-action-btn') ? like.closest('.post-action-btn') : like;
      if (anchor && anchor.nextSibling) bar.insertBefore(btn, anchor.nextSibling);
      else bar.appendChild(btn);
    }
    paintReactions(content, post);
    paintPoll(content, post);
  }

  function scan() {
    document.querySelectorAll('.post-footer-actions').forEach(attach);
    ensureComposerButton();
  }

  // Keep counters fresh after a realtime post refresh, without re-rendering.
  function refreshAll() {
    document.querySelectorAll('.xr-row[data-post-id]').forEach(function (row) {
      var p = findPost(row.dataset.postId);
      if (p) paintReactions(row.parentElement, p);
    });
    document.querySelectorAll('.xp-poll[data-post-id]').forEach(function (box) {
      var p = findPost(box.dataset.postId);
      if (p && p.poll) paintPoll(box.parentElement, p);
    });
  }

  // ========================================================= daily bonus
  async function loadDaily() {
    if (!me()) return;
    var d;
    try { d = await api('GET', '/api/daily'); } catch (e) { return; }
    var feed = document.getElementById('feedTabContent');
    var card = document.getElementById('xdDaily');
    if (!d.available) { if (card) card.remove(); return; }
    if (!feed) return;
    if (!card) {
      card = document.createElement('div');
      card.id = 'xdDaily';
      card.className = 'xd-card';
      var stories = document.getElementById('xnStoriesBar');
      if (stories) stories.insertAdjacentElement('afterend', card);
      else feed.insertBefore(card, feed.firstChild);
    }
    // A rolling 7-day window from the server, so the streak reads as endless.
    var strip = Array.isArray(d.strip) ? d.strip : [];
    var days = strip.map(function (s) {
      var cls = s.state === 'done' ? ' is-done' : (s.state === 'today' ? ' is-today' : '');
      if (s.milestone) cls += ' is-milestone';
      return '<span class="xd-day' + cls + '" title="' + s.n + '-й день"><small>' + s.n + '</small>'
        + (s.milestone ? '⭐' : s.reward) + '</span>';
    }).join('');
    var sub = d.nextStreak > 1
      ? '🔥 Серия ' + d.nextStreak + ' ' + plural(d.nextStreak, 'день', 'дня', 'дней') + ' подряд' + (d.best > d.nextStreak ? ' · рекорд ' + d.best : '')
      : 'Заходите каждый день — серия и награда растут без конца';
    var mile = d.milestone ? '<span class="xd-mile">+' + d.milestone + ' за ' + d.nextStreak + '-й день!</span>' : '';
    card.innerHTML = '<div class="xd-top"><div class="xd-gift" aria-hidden="true">🎁</div>'
      + '<div class="xd-copy"><b>Ежедневный бонус</b><small>' + sub + '</small></div>'
      + '<button type="button" class="submit-button xd-claim">+' + d.reward + ' nights</button></div>'
      + mile
      + '<div class="xd-days">' + days + '</div>';
    card.querySelector('.xd-claim').onclick = async function () {
      this.disabled = true;
      try {
        var r = await api('POST', '/api/daily/claim');
        msg('+' + r.reward + ' nights! Серия: ' + r.streak + ' ' + plural(r.streak, 'день', 'дня', 'дней'));
        var u = me();
        if (u) {
          u.points = r.balance;
          try { if (typeof window.setActiveSession === 'function') window.setActiveSession(u); } catch (e) { /* ignore */ }
        }
        if (typeof window.updateUserPointsDisplay === 'function') window.updateUserPointsDisplay();
        card.classList.add('is-claimed');
        setTimeout(function () { card.remove(); }, 450);
      } catch (e) {
        msg(e.message, true);
        this.disabled = false;
      }
    };
  }

  // ============================================================== trends
  async function loadTrends() {
    var results = document.getElementById('searchResultsTimeline');
    var input = document.getElementById('searchInput');
    if (!results || !input) return;
    var box = document.getElementById('xtTrends');
    if (!box) {
      box = document.createElement('div');
      box.id = 'xtTrends';
      box.className = 'xt-box';
      results.parentElement.insertBefore(box, results);
      input.addEventListener('input', function () { box.style.display = input.value.trim() ? 'none' : ''; });
    }
    var d;
    try { d = await api('GET', '/api/trends'); } catch (e) { return; }
    var list = d.trends || [];
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="xt-head">В тренде за неделю</div>' + list.map(function (t, i) {
      return '<button type="button" class="xt-row" data-tag="' + esc(t.tag) + '"><span class="xt-n">' + (i + 1) + '</span>'
        + '<span class="xt-copy"><b>#' + esc(t.tag) + '</b><small>' + fmt(t.posts) + ' ' + plural(t.posts, 'пост', 'поста', 'постов') + (t.likes ? ' · ' + fmt(t.likes) + ' ♥' : '') + '</small></span></button>';
    }).join('');
    box.querySelectorAll('.xt-row').forEach(function (b) {
      b.onclick = function () {
        input.value = '#' + b.dataset.tag;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      };
    });
    box.style.display = input.value.trim() ? 'none' : '';
  }

  // ================================================================ boot
  var queued = false;
  var obs = new MutationObserver(function () {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; scan(); }, 80);
  });

  async function init() {
    if (me()) {
      try { myVotes = (await api('GET', '/api/polls/mine')).votes || {}; } catch (e) { /* not signed in */ }
    }
    scan();
    obs.observe(document.body, { childList: true, subtree: true });
    setInterval(refreshAll, 5000);
    loadDaily();
    loadTrends();
    // Back to the feed or search: re-check the bonus and trends.
    if (typeof window.switchDockTab === 'function' && !window.switchDockTab.__xnExtras) {
      var orig = window.switchDockTab;
      var wrapped = function (tab) {
        var r = orig.apply(this, arguments);
        if (tab === 'feed') loadDaily();
        if (tab === 'search') loadTrends();
        return r;
      };
      wrapped.__xnExtras = true;
      Object.keys(orig).forEach(function (k) { wrapped[k] = orig[k]; });
      window.switchDockTab = wrapped;
    }
  }

  window.XNightPolls = { takeDraft: takeDraft };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
