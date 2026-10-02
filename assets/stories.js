/**
 * Stories (server: routes/stories.js).
 *   - a row of circles above the feed: yours first, unwatched with a ring;
 *   - the editor: a photo or video with a caption, or text on a colour;
 *   - the viewer: progress bars, tap left/right, hold to pause, swipe down
 *     to close; the author sees who watched and can delete.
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
  var BG = ['violet', 'sunset', 'ocean', 'forest', 'night', 'rose'];
  var PHOTO_MS = 5500;
  var groups = [];

  async function api(method, url, body) {
    var res = await fetch(url, { method: method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    var d = {};
    try { d = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
    return d;
  }

  function ago(ts) {
    var m = Math.max(1, Math.round((Date.now() - ts) / 60000));
    if (m < 60) return m + ' мин';
    return Math.round(m / 60) + ' ч';
  }

  function avatar(g, size) {
    if (typeof window.getUserAvatarHtml === 'function') {
      try { return window.getUserAvatarHtml({ login: g.login, name: g.name, avatarImg: g.avatarImg }, size); } catch (e) { /* fall through */ }
    }
    return g.avatarImg
      ? '<img src="' + esc(g.avatarImg) + '" alt="" style="width:' + size + 'px;height:' + size + 'px;border-radius:50%;object-fit:cover">'
      : '<span class="xs-letter" style="width:' + size + 'px;height:' + size + 'px">' + esc((g.name || g.login || '?').charAt(0).toUpperCase()) + '</span>';
  }

  // ------------------------------------------------------------------ bar
  function bar() {
    var feed = document.getElementById('feedTabContent');
    if (!feed) return null;
    var el = document.getElementById('xnStoriesBar');
    if (!el) {
      el = document.createElement('div');
      el.id = 'xnStoriesBar';
      el.className = 'xs-bar';
      el.setAttribute('aria-label', 'Истории');
      feed.insertBefore(el, feed.firstChild);
    }
    return el;
  }

  function renderBar() {
    var el = bar();
    var who = me();
    if (!el || !who) return;
    var mine = groups.find(function (g) { return g.isMine; });
    var others = groups.filter(function (g) { return !g.isMine; });
    var self = { login: who.login, name: who.name, avatarImg: who.avatarImg };
    var html = '<button type="button" class="xs-item" data-act="' + (mine ? 'open' : 'new') + '" data-login="' + esc(who.login) + '">'
      + '<span class="xs-ring' + (mine ? (mine.allViewed ? ' is-seen' : '') : ' is-none') + '">' + avatar(self, 58)
      + '<span class="xs-plus" data-act="new" title="Добавить историю">+</span></span>'
      + '<span class="xs-name">Моя история</span></button>';
    html += others.map(function (g) {
      return '<button type="button" class="xs-item" data-act="open" data-login="' + esc(g.login) + '">'
        + '<span class="xs-ring' + (g.allViewed ? ' is-seen' : '') + '">' + avatar(g, 58) + '</span>'
        + '<span class="xs-name">' + esc(g.name) + '</span></button>';
    }).join('');
    el.innerHTML = html;
    el.querySelectorAll('.xs-item').forEach(function (b) {
      b.onclick = function (e) {
        var act = e.target.closest('[data-act="new"]') ? 'new' : b.dataset.act;
        if (act === 'new') openEditor();
        else openViewer(b.dataset.login);
      };
    });
  }

  async function load() {
    if (!me()) return;
    try {
      var d = await api('GET', '/api/stories');
      groups = d.groups || [];
    } catch (e) { return; }
    renderBar();
  }

  // --------------------------------------------------------------- editor
  var editor = null;
  var draft = { media: null, mediaType: null, text: '', bg: 'violet' };

  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onerror = function () { reject(new Error('Не удалось прочитать файл')); };
      r.onload = function () {
        if (file.type === 'image/gif') return resolve(r.result);
        var img = new Image();
        img.onerror = function () { resolve(r.result); };
        img.onload = function () {
          var max = 1440;
          var k = Math.min(1, max / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.round(img.width * k);
          c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.86));
        };
        img.src = r.result;
      };
      r.readAsDataURL(file);
    });
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onerror = function () { reject(new Error('Не удалось прочитать файл')); };
      r.onload = function () { resolve(r.result); };
      r.readAsDataURL(file);
    });
  }

  function buildEditor() {
    editor = document.createElement('div');
    editor.className = 'xs-overlay xs-editor';
    editor.innerHTML = '<div class="xs-sheet" role="dialog" aria-label="Новая история">'
      + '<div class="xs-sheet-head"><b>Новая история</b><button type="button" class="xs-x" data-e="close" aria-label="Закрыть">&times;</button></div>'
      + '<div class="xs-stage" data-e="stage"></div>'
      + '<div class="xs-tools">'
      + '<label class="xs-tool"><input type="file" accept="image/*,video/mp4,video/webm" data-e="file" hidden>Фото или видео</label>'
      + '<button type="button" class="xs-tool" data-e="textmode">Только текст</button>'
      + '</div>'
      + '<div class="xs-bgs" data-e="bgs">' + BG.map(function (b) { return '<button type="button" class="xs-bg xs-bg-' + b + '" data-bg="' + b + '" aria-label="Фон ' + b + '"></button>'; }).join('') + '</div>'
      + '<textarea class="input xs-caption" data-e="text" maxlength="220" rows="2" placeholder="Подпись или текст истории…"></textarea>'
      + '<button type="button" class="submit-button xs-publish" data-e="publish">Опубликовать на 24 часа</button>'
      + '</div>';
    document.body.appendChild(editor);
    var q = function (k) { return editor.querySelector('[data-e="' + k + '"]'); };
    q('close').onclick = closeEditor;
    editor.addEventListener('click', function (e) { if (e.target === editor) closeEditor(); });
    q('file').onchange = async function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (!f) return;
      if (f.size > 25 * 1024 * 1024) { msg('Файл больше 25 МБ', true); return; }
      try {
        draft.mediaType = f.type.indexOf('video/') === 0 ? 'video' : 'image';
        draft.media = draft.mediaType === 'video' ? await readFile(f) : await shrinkImage(f);
        paintStage();
      } catch (e) { msg(e.message, true); }
    };
    q('textmode').onclick = function () { draft.media = null; draft.mediaType = null; paintStage(); q('text').focus(); };
    q('bgs').onclick = function (e) {
      var b = e.target.closest('[data-bg]');
      if (!b) return;
      draft.bg = b.dataset.bg;
      paintStage();
    };
    q('text').oninput = function () { draft.text = this.value; paintStage(true); };
    q('publish').onclick = publish;
  }

  function paintStage(textOnly) {
    var stage = editor.querySelector('[data-e="stage"]');
    editor.querySelectorAll('.xs-bg').forEach(function (b) { b.classList.toggle('is-on', b.dataset.bg === draft.bg); });
    editor.querySelector('[data-e="bgs"]').style.display = draft.media ? 'none' : '';
    var caption = '<div class="xs-cap' + (draft.media ? '' : ' is-big') + '">' + esc(draft.text) + '</div>';
    if (textOnly && stage.querySelector('.xs-cap')) {
      stage.querySelector('.xs-cap').outerHTML = caption;
      return;
    }
    var mediaHtml = draft.media
      ? (draft.mediaType === 'video'
        ? '<video src="' + draft.media + '" autoplay muted loop playsinline></video>'
        : '<img src="' + draft.media + '" alt="">')
      : '';
    stage.className = 'xs-stage' + (draft.media ? '' : ' xs-bg-' + draft.bg);
    stage.innerHTML = mediaHtml + caption;
  }

  function openEditor() {
    if (!editor) buildEditor();
    draft = { media: null, mediaType: null, text: '', bg: 'violet' };
    editor.querySelector('[data-e="text"]').value = '';
    paintStage();
    editor.style.display = 'flex';
    requestAnimationFrame(function () { editor.classList.add('is-open'); });
  }

  function closeEditor() {
    if (!editor) return;
    editor.classList.remove('is-open');
    setTimeout(function () { editor.style.display = 'none'; }, 180);
  }

  async function publish() {
    var btn = editor.querySelector('[data-e="publish"]');
    if (!draft.media && !draft.text.trim()) { msg('Добавьте фото, видео или текст', true); return; }
    btn.disabled = true;
    btn.textContent = 'Публикуем…';
    try {
      await api('POST', '/api/stories', { media: draft.media, text: draft.text, bg: draft.bg });
      closeEditor();
      msg('История опубликована на 24 часа');
      await load();
    } catch (e) {
      msg(e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Опубликовать на 24 часа';
    }
  }

  // --------------------------------------------------------------- viewer
  var V = null; // { el, gi, si, timer, start, left, paused, video }

  function buildViewer() {
    var el = document.createElement('div');
    el.className = 'xs-overlay xs-viewer';
    el.innerHTML = '<div class="xs-frame" data-v="frame">'
      + '<div class="xs-bars" data-v="bars"></div>'
      + '<div class="xs-head"><span data-v="ava"></span><span class="xs-who"><b data-v="name"></b><small data-v="time"></small></span>'
      + '<button type="button" class="xs-x" data-v="close" aria-label="Закрыть">&times;</button></div>'
      + '<div class="xs-body" data-v="body"></div>'
      + '<button type="button" class="xs-nav is-prev" data-v="prev" aria-label="Назад"></button>'
      + '<button type="button" class="xs-nav is-next" data-v="next" aria-label="Дальше"></button>'
      + '<div class="xs-foot" data-v="foot"></div>'
      + '</div>';
    document.body.appendChild(el);
    var q = function (k) { return el.querySelector('[data-v="' + k + '"]'); };
    q('close').onclick = closeViewer;
    q('prev').onclick = function () { step(-1); };
    q('next').onclick = function () { step(1); };
    el.addEventListener('click', function (e) { if (e.target === el) closeViewer(); });
    // Hold to pause; swipe down to close.
    var y0 = null;
    var frame = q('frame');
    frame.addEventListener('pointerdown', function (e) { y0 = e.clientY; pause(true); });
    frame.addEventListener('pointerup', function (e) {
      var dy = y0 == null ? 0 : e.clientY - y0;
      y0 = null;
      if (dy > 90) { closeViewer(); return; }
      pause(false);
    });
    frame.addEventListener('pointercancel', function () { y0 = null; pause(false); });
    document.addEventListener('keydown', function (e) {
      if (!V || V.el.style.display === 'none') return;
      if (e.key === 'Escape') closeViewer();
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    });
    return el;
  }

  function openViewer(login) {
    var gi = groups.findIndex(function (g) { return g.login === login; });
    if (gi === -1) return;
    if (!V) V = { el: buildViewer() };
    var g = groups[gi];
    var si = g.items.findIndex(function (i) { return !i.viewed; });
    V.gi = gi;
    V.si = si === -1 ? 0 : si;
    V.el.style.display = 'flex';
    document.body.classList.add('xs-locked');
    requestAnimationFrame(function () { V.el.classList.add('is-open'); });
    show();
  }

  function closeViewer() {
    if (!V) return;
    clearTimeout(V.timer);
    if (V.video) { try { V.video.pause(); } catch (e) { /* ignore */ } }
    V.el.classList.remove('is-open');
    document.body.classList.remove('xs-locked');
    setTimeout(function () { V.el.style.display = 'none'; }, 180);
    renderBar();
  }

  function show() {
    var g = groups[V.gi];
    var s = g && g.items[V.si];
    if (!s) { closeViewer(); return; }
    var q = function (k) { return V.el.querySelector('[data-v="' + k + '"]'); };
    clearTimeout(V.timer);
    q('ava').innerHTML = avatar(g, 34);
    q('name').textContent = g.name;
    q('time').textContent = ago(s.createdAt);
    q('bars').innerHTML = g.items.map(function (_, i) {
      return '<span class="xs-bar-track"><i style="width:' + (i < V.si ? 100 : 0) + '%"></i></span>';
    }).join('');
    var body = q('body');
    body.className = 'xs-body' + (s.media ? '' : ' xs-bg-' + s.bg);
    V.video = null;
    if (s.media && s.mediaType === 'video') {
      body.innerHTML = '<video src="' + esc(s.media) + '" autoplay playsinline></video>';
      V.video = body.querySelector('video');
    } else if (s.media) {
      body.innerHTML = '<img src="' + esc(s.media) + '" alt="">';
    } else {
      body.innerHTML = '';
    }
    if (s.text) body.insertAdjacentHTML('beforeend', '<div class="xs-cap' + (s.media ? '' : ' is-big') + '">' + esc(s.text) + '</div>');

    var foot = q('foot');
    if (g.isMine) {
      foot.innerHTML = '<button type="button" class="xs-views" data-v="views">'
        + '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
        + (s.viewsCount || 0) + ' просмотров</button>'
        + '<button type="button" class="xs-del" data-v="del">Удалить</button>';
      q('views').onclick = function (e) { e.stopPropagation(); openViewers(s); };
      q('del').onclick = function (e) { e.stopPropagation(); removeStory(s); };
    } else {
      foot.innerHTML = '';
    }

    if (!s.viewed) {
      s.viewed = true;
      g.allViewed = g.items.every(function (i) { return i.viewed; });
      api('POST', '/api/stories/' + encodeURIComponent(s.id) + '/view').catch(function () {});
    }
    run(V.video ? null : PHOTO_MS);
  }

  function run(duration) {
    var fill = V.el.querySelectorAll('.xs-bar-track i')[V.si];
    if (V.video) {
      V.video.onloadedmetadata = function () { run(Math.min(60000, (V.video.duration || 15) * 1000)); };
      if (!(V.video.duration > 0)) return;
      duration = Math.min(60000, V.video.duration * 1000);
    }
    V.left = duration;
    V.total = duration;
    V.start = Date.now();
    if (fill) {
      fill.style.transition = 'none';
      fill.style.width = '0%';
      void fill.offsetWidth;
      fill.style.transition = 'width ' + duration + 'ms linear';
      fill.style.width = '100%';
    }
    V.timer = setTimeout(function () { step(1); }, duration);
  }

  function pause(on) {
    if (!V || V.left == null) return;
    var fill = V.el.querySelectorAll('.xs-bar-track i')[V.si];
    if (on && !V.paused) {
      V.paused = true;
      clearTimeout(V.timer);
      V.left -= Date.now() - V.start;
      if (fill) {
        fill.style.transition = 'none';
        fill.style.width = (100 * (1 - V.left / V.total)) + '%';
      }
      if (V.video) V.video.pause();
    } else if (!on && V.paused) {
      V.paused = false;
      V.start = Date.now();
      if (fill) {
        fill.style.transition = 'width ' + V.left + 'ms linear';
        fill.style.width = '100%';
      }
      if (V.video) V.video.play().catch(function () {});
      V.timer = setTimeout(function () { step(1); }, Math.max(0, V.left));
    }
  }

  function step(dir) {
    if (!V) return;
    V.paused = false;
    var g = groups[V.gi];
    var si = V.si + dir;
    if (si >= 0 && si < g.items.length) { V.si = si; show(); return; }
    var gi = V.gi + dir;
    if (gi < 0 || gi >= groups.length) { closeViewer(); return; }
    V.gi = gi;
    V.si = dir > 0 ? 0 : groups[gi].items.length - 1;
    show();
  }

  async function openViewers(s) {
    pause(true);
    var sheet = document.createElement('div');
    sheet.className = 'xs-viewers';
    sheet.innerHTML = '<div class="xs-viewers-head"><b>Просмотры</b><button type="button" class="xs-x" aria-label="Закрыть">&times;</button></div><div class="xs-viewers-list"><div class="xs-empty">Загрузка…</div></div>';
    V.el.querySelector('[data-v="frame"]').appendChild(sheet);
    var close = function () { sheet.remove(); pause(false); };
    sheet.querySelector('.xs-x').onclick = function (e) { e.stopPropagation(); close(); };
    sheet.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    sheet.addEventListener('pointerup', function (e) { e.stopPropagation(); });
    try {
      var d = await api('GET', '/api/stories/' + encodeURIComponent(s.id) + '/viewers');
      var list = d.viewers || [];
      sheet.querySelector('.xs-viewers-list').innerHTML = list.length ? list.map(function (v) {
        return '<div class="xs-viewer-row">' + avatar(v, 34) + '<span><b>' + esc(v.name) + '</b><small>@' + esc(v.login) + ' · ' + ago(v.at) + ' назад</small></span></div>';
      }).join('') : '<div class="xs-empty">Пока никто не посмотрел</div>';
    } catch (e) {
      sheet.querySelector('.xs-viewers-list').innerHTML = '<div class="xs-empty">' + esc(e.message) + '</div>';
    }
  }

  async function removeStory(s) {
    pause(true);
    if (!confirm('Удалить эту историю?')) { pause(false); return; }
    try {
      await api('POST', '/api/stories/' + encodeURIComponent(s.id) + '/delete');
      msg('История удалена');
      closeViewer();
      await load();
    } catch (e) {
      msg(e.message, true);
      pause(false);
    }
  }

  // ----------------------------------------------------------------- boot
  function init() {
    if (!me()) return;
    load();
    setInterval(function () { if (document.visibilityState === 'visible') load(); }, 60000);
    window.addEventListener('xn:data-changed', function (e) {
      if (e.detail && e.detail.section === 'stories') load();
    });
    // The feed re-renders its container on some navigations.
    new MutationObserver(function () {
      if (document.getElementById('feedTabContent') && !document.getElementById('xnStoriesBar') && groups) renderBar();
    }).observe(document.body, { childList: true, subtree: true });
  }
  window.XNightStories = { open: openEditor, reload: load };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
