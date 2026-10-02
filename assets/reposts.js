/**
 * Repost button on every post: adds itself to each `.post-footer-actions`
 * (the feed, profiles, publics and the post page all render their own
 * markup), toggles POST /api/repost, and its counter opens the list of who
 * reposted (the likes page, «Репосты» tab).
 */
(function () {
  'use strict';

  var ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/></svg>';

  function me() {
    try { return typeof window.getActiveSession === 'function' ? window.getActiveSession() : null; } catch (e) { return null; }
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

  function paint(btn, post) {
    var who = me();
    var login = who && who.login ? String(who.login).toLowerCase() : '';
    var list = post && Array.isArray(post.reposts) ? post.reposts : [];
    var mine = login && list.indexOf(login) !== -1;
    var own = post && login && String(post.authorHandle || '').toLowerCase() === login;
    btn.classList.toggle('is-reposted', !!mine);
    btn.disabled = !!own;
    btn.title = own ? 'Свою публикацию нельзя репостнуть' : (mine ? 'Отменить репост' : 'Репостнуть');
    btn.querySelector('.xn-repost-count').textContent = list.length;
  }

  function attach(bar) {
    if (bar.querySelector('.xn-repost-btn')) return;
    var id = postIdOf(bar);
    if (!id) return;
    var post = findPost(id);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'post-action-btn xn-repost-btn';
    btn.dataset.postId = id;
    btn.innerHTML = ICON + '<span class="xn-repost-count" role="button" tabindex="0" title="Кто репостнул">0</span>';
    var commentBtn = bar.querySelector('.comment-btn');
    if (commentBtn && commentBtn.nextSibling) bar.insertBefore(btn, commentBtn.nextSibling);
    else bar.appendChild(btn);
    paint(btn, post);

    btn.addEventListener('click', async function (e) {
      e.stopPropagation();
      if (e.target.closest('.xn-repost-count')) {
        if (typeof window.openRepostsPage === 'function') window.openRepostsPage(id);
        return;
      }
      if (btn.disabled || btn.dataset.busy) return;
      btn.dataset.busy = '1';
      try {
        var res = await fetch('/api/repost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ postId: id }) });
        var d = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(d.error || 'Ошибка');
        var p = findPost(id);
        var who = me();
        var login = who && who.login ? String(who.login).toLowerCase() : '';
        if (p && login) {
          if (!Array.isArray(p.reposts)) p.reposts = [];
          if (!p.repostedAt || typeof p.repostedAt !== 'object') p.repostedAt = {};
          var i = p.reposts.indexOf(login);
          if (d.reposted && i === -1) { p.reposts.push(login); p.repostedAt[login] = Date.now(); }
          if (!d.reposted && i !== -1) { p.reposts.splice(i, 1); delete p.repostedAt[login]; }
        }
        document.querySelectorAll('.xn-repost-btn[data-post-id="' + id + '"]').forEach(function (b) { paint(b, p || { reposts: [] }); });
        if (typeof window.showCustomMessage === 'function') window.showCustomMessage(d.reposted ? 'Репост в вашем профиле' : 'Репост отменён');
      } catch (err) {
        if (typeof window.showCustomMessage === 'function') window.showCustomMessage(err.message, true);
      } finally {
        delete btn.dataset.busy;
      }
    });
  }

  function scan(root) {
    (root || document).querySelectorAll('.post-footer-actions').forEach(attach);
  }

  // Keep counters fresh when the feed re-syncs, without re-rendering posts.
  function refreshCounts() {
    document.querySelectorAll('.xn-repost-btn').forEach(function (b) {
      var p = findPost(b.dataset.postId);
      if (p) paint(b, p);
    });
  }

  var queued = false;
  var obs = new MutationObserver(function () {
    if (queued) return;
    queued = true;
    // setTimeout, not requestAnimationFrame: rAF does not run in background tabs.
    setTimeout(function () { queued = false; scan(); }, 60);
  });

  function init() {
    scan();
    obs.observe(document.body, { childList: true, subtree: true });
    setInterval(refreshCounts, 5000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
