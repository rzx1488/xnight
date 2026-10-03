/**
 * Edit your own posts, and hide blocked users' posts from the feed.
 * Server: POST /api/edit_post, /api/block, /api/unblock.
 *
 * Like the other add-ons, this attaches to rendered posts via a MutationObserver
 * and finds the post id from the existing delete button's onclick.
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
  var token = function () { return localStorage.getItem('xnight_token') || sessionStorage.getItem('xnight_token') || ''; };

  function api(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Ошибка'); return d; }); });
  }

  function postIdFromDelete(btn) {
    var m = String(btn.getAttribute('onclick') || '').match(/deletePostFromFeed\('([^']+)'/);
    return m ? m[1] : null;
  }

  function findPostObj(id) {
    try { return (window.getPosts ? window.getPosts() : []).find(function (p) { return String(p.id) === String(id); }) || null; } catch (e) { return null; }
  }

  // ------------------------------------------------------------- edit button
  function injectEdit(delBtn) {
    if (delBtn.dataset.xnEdit) return;
    delBtn.dataset.xnEdit = '1';
    var id = postIdFromDelete(delBtn);
    if (!id) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'post-edit-btn';
    btn.title = 'Редактировать';
    btn.setAttribute('aria-label', 'Редактировать запись');
    btn.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
    btn.addEventListener('click', function (e) { e.stopPropagation(); startEdit(id, delBtn); });
    delBtn.parentNode.insertBefore(btn, delBtn);
  }

  function startEdit(id, delBtn) {
    var card = delBtn.closest('.post-item') || delBtn.closest('.post-content') || delBtn.closest('[class*="post"]');
    if (!card) return;
    var textEl = card.querySelector('.post-text, .tweet-detail-text, .post-content > div');
    var p = findPostObj(id);
    var current = p ? String(p.text || '') : (textEl ? textEl.textContent : '');
    if (card.querySelector('.xn-edit-box')) return;
    var box = document.createElement('div');
    box.className = 'xn-edit-box';
    box.innerHTML = '<textarea class="input xn-edit-ta" maxlength="5000" rows="3"></textarea>'
      + '<div class="xn-edit-row"><button type="button" class="xn-edit-cancel">Отмена</button><button type="button" class="xn-edit-save">Сохранить</button></div>';
    if (textEl) { textEl.style.display = 'none'; textEl.parentNode.insertBefore(box, textEl.nextSibling); }
    else card.appendChild(box);
    var ta = box.querySelector('.xn-edit-ta');
    ta.value = current;
    ta.focus();
    var close = function () { box.remove(); if (textEl) textEl.style.display = ''; };
    box.querySelector('.xn-edit-cancel').onclick = function (e) { e.stopPropagation(); close(); };
    box.querySelector('.xn-edit-save').onclick = async function (e) {
      e.stopPropagation();
      var text = ta.value.trim();
      this.disabled = true;
      try {
        var d = await api('/api/edit_post', { postId: id, text: text });
        if (p) { p.text = d.post.text; p.editedAt = d.post.editedAt; if (window.savePosts) try { window.savePosts(window.getPosts()); } catch (x) {} }
        if (textEl) {
          var html = (window.xnightRichText ? window.xnightRichText(d.post.text, true) : esc(d.post.text));
          textEl.innerHTML = html + ' <span class="xn-edited">(изменено)</span>';
        }
        msg('Запись изменена');
        close();
      } catch (err) { this.disabled = false; msg(err.message, true); }
    };
  }

  // --------------------------------------------------------------- blocking
  function blockedSet() {
    var u = me();
    var list = u && Array.isArray(u.blocked) ? u.blocked : [];
    return new Set(list.map(function (l) { return String(l).toLowerCase(); }));
  }
  window.xnIsBlocked = function (login) { return blockedSet().has(String(login || '').toLowerCase()); };

  window.xnToggleBlock = async function (login) {
    var l = String(login || '').toLowerCase();
    if (!l) return;
    var blocked = window.xnIsBlocked(l);
    if (!blocked && !window.confirm('Заблокировать @' + l + '? Вы не сможете писать и звонить друг другу, и не увидите посты друг друга.')) return;
    try {
      var d = await api(blocked ? '/api/unblock' : '/api/block', { login: l });
      var u = me();
      if (u) { u.blocked = d.blocked || []; try { if (window.setActiveSession) window.setActiveSession(u); } catch (e) {} }
      msg(blocked ? 'Разблокирован @' + l : 'Заблокирован @' + l);
      filterFeed();
      document.querySelectorAll('[data-xn-block]').forEach(function (b) {
        if (b.dataset.xnBlock === l) b.textContent = window.xnIsBlocked(l) ? 'Разблокировать' : 'Заблокировать';
      });
    } catch (e) { msg(e.message, true); }
  };

  // Hide posts and comments authored by blocked users.
  function filterFeed() {
    var set = blockedSet();
    if (!set.size) {
      document.querySelectorAll('.xn-blocked-hidden').forEach(function (el) { el.classList.remove('xn-blocked-hidden'); });
      return;
    }
    document.querySelectorAll('.post-item, .comment-item').forEach(function (el) {
      var a = el.querySelector('[onclick*="openUserProfile"]');
      var m = a && String(a.getAttribute('onclick')).match(/openUserProfile(?:Directly)?\('([^']+)'/);
      var who = m ? m[1].toLowerCase() : '';
      el.classList.toggle('xn-blocked-hidden', !!who && set.has(who));
    });
  }

  // ------------------------------------------------------------------- boot
  var queued = false;
  var obs = new MutationObserver(function () {
    if (queued) return;
    queued = true;
    setTimeout(function () {
      queued = false;
      document.querySelectorAll('.post-delete-btn').forEach(injectEdit);
      filterFeed();
    }, 120);
  });

  function init() {
    document.querySelectorAll('.post-delete-btn').forEach(injectEdit);
    filterFeed();
    obs.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
