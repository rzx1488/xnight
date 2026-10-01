/**
 * Sign in with a QR code.
 *
 *   New device (login screen): «Сканировать QR-код» shows a QR that encodes
 *   https://xnight.online/app#qr-login/<token> and polls /api/qr/status.
 *
 *   Signed-in phone: Settings → Сессии → «Сканировать QR-код для входа»
 *   opens the camera (or the phone's camera app opens the link above); the
 *   phone shows which device asks to sign in and only signs it in after
 *   «Разрешить» (/api/qr/describe → /api/qr/authorize).
 */
(function () {
  'use strict';

  var POLL_MS = 2000;
  var poll = null;
  var token = null;
  var expiresAt = 0;

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var msg = function (t, e) { if (typeof window.showCustomMessage === 'function') window.showCustomMessage(t, e); };

  async function post(url, body) {
    var res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    var d = {};
    try { d = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) throw new Error(d.error || 'Ошибка ' + res.status);
    return d;
  }

  function describeUa(ua) {
    if (typeof window.describeUserAgent === 'function') return window.describeUserAgent(ua);
    return String(ua || 'Неизвестное устройство').slice(0, 60);
  }

  // ------------------------------------------------------------------
  // New device: show the QR and wait for the phone
  // ------------------------------------------------------------------
  function setLoginFormVisible(show) {
    document.querySelectorAll('#authForm .input-wrapper').forEach(function (e) { e.style.display = show ? '' : 'none'; });
    ['submitBtn', 'qrLoginBtn'].forEach(function (id) { var e = $(id); if (e) e.style.display = show ? 'block' : 'none'; });
    var sw = $('switchMode'); if (sw) sw.style.display = show ? 'block' : 'none';
    var step = $('qrLoginStep'); if (step) step.style.display = show ? 'none' : 'flex';
  }

  async function newCode() {
    var d = await post('/api/qr/generate', {});
    token = d.token;
    expiresAt = Date.now() + (Number(d.ttlMs) || 300000) - 5000;
    var img = $('qrLoginImage');
    if (img) img.src = '/api/qr/image?token=' + encodeURIComponent(token) + '&_=' + Date.now();
  }

  async function tick() {
    if (!token) return;
    if (Date.now() > expiresAt) { try { await newCode(); } catch (e) { /* retry next tick */ } return; }
    var d;
    try { d = await post('/api/qr/status', { token: token }); }
    catch (e) { try { await newCode(); } catch (err) { /* retry */ } return; }
    if (d.status !== 'authorized') return;
    stopPolling();
    if (d.requires2FA) {
      window.__xnightPending2fa = d.pending2fa || '';
      try { pendingUserForTfa = d.user || null; } catch (e) { /* app.html not loaded */ }
      setLoginFormVisible(true);
      if (typeof window.switchToTfaVerifyStep === 'function') {
        window.switchToTfaVerifyStep(d.totp ? [] : (d.questions || []));
      }
      return;
    }
    if (d.user && typeof window.setActiveSession === 'function') window.setActiveSession(d.user);
    location.reload();
  }

  function stopPolling() { if (poll) clearInterval(poll); poll = null; }

  window.startQrLogin = async function () {
    setLoginFormVisible(false);
    try {
      await newCode();
    } catch (e) {
      setLoginFormVisible(true);
      msg(e.message || 'Не удалось получить QR-код', true);
      return;
    }
    stopPolling();
    poll = setInterval(tick, POLL_MS);
  };

  window.cancelQrLogin = function () {
    stopPolling();
    token = null;
    setLoginFormVisible(true);
  };

  // ------------------------------------------------------------------
  // Signed-in phone: scan, confirm, approve
  // ------------------------------------------------------------------
  var sheet = null;
  var scanner = null;

  function buildSheet() {
    if (sheet) return sheet;
    sheet = document.createElement('div');
    sheet.className = 'modal-overlay';
    sheet.id = 'qrApproveModal';
    sheet.style.cssText = 'display:none;z-index:1000000;align-items:center;justify-content:center;';
    sheet.innerHTML = '<div class="modal-card" style="max-width:400px;width:92%;padding:22px;text-align:center;">'
      + '<button class="modal-close" type="button" data-q="close">&times;</button>'
      + '<h2 style="font-size:19px;font-weight:800;margin:0 0 6px;color:var(--text-main)" data-q="title">Вход по QR-коду</h2>'
      + '<div style="font-size:13.5px;color:var(--text-muted);margin-bottom:14px" data-q="sub">Наведите камеру на QR-код на экране входа.</div>'
      + '<div id="qrScanBox" style="width:100%;max-width:320px;margin:0 auto 12px;border-radius:16px;overflow:hidden;background:#000"></div>'
      + '<div data-q="confirm" style="display:none;text-align:left;margin:4px 0 14px;padding:12px 14px;border-radius:14px;border:1px solid var(--border-color);background:var(--input-bg)"></div>'
      + '<div data-q="err" style="display:none;color:#ef4444;font-size:13.5px;margin-bottom:10px"></div>'
      + '<div style="display:flex;gap:10px">'
      + '<button type="button" class="profile-edit-btn" style="flex:1;padding:11px" data-q="cancel">Отмена</button>'
      + '<button type="button" class="tweet-post-btn" style="flex:1;padding:11px;display:none" data-q="allow">Разрешить вход</button>'
      + '</div></div>';
    document.body.appendChild(sheet);
    var close = function () { closeSheet(); };
    sheet.querySelector('[data-q="close"]').onclick = close;
    sheet.querySelector('[data-q="cancel"]').onclick = close;
    sheet.addEventListener('click', function (e) { if (e.target === sheet) close(); });
    return sheet;
  }
  var q = function (k) { return sheet.querySelector('[data-q="' + k + '"]'); };

  function showError(t) { var e = q('err'); e.textContent = t; e.style.display = t ? 'block' : 'none'; }

  function openSheet() {
    buildSheet();
    showError('');
    q('confirm').style.display = 'none';
    q('allow').style.display = 'none';
    q('title').textContent = 'Вход по QR-коду';
    q('sub').textContent = 'Наведите камеру на QR-код на экране входа другого устройства.';
    $('qrScanBox').style.display = '';
    sheet.style.display = 'flex';
    requestAnimationFrame(function () { sheet.classList.add('show'); });
  }

  async function stopScanner() {
    if (!scanner) return;
    try { await scanner.stop(); } catch (e) { /* already stopped */ }
    try { scanner.clear(); } catch (e) { /* ignore */ }
    scanner = null;
  }

  function closeSheet() {
    stopScanner();
    if (!sheet) return;
    sheet.classList.remove('show');
    setTimeout(function () { sheet.style.display = 'none'; }, 200);
  }

  function loadScannerLib() {
    if (window.Html5Qrcode) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = '/assets/vendor/html5-qrcode-2.3.8.min.js';
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Не удалось загрузить сканер')); };
      document.head.appendChild(s);
    });
  }

  function tokenFrom(text) {
    var t = String(text || '').trim();
    var m = t.match(/qr-login\/([a-f0-9]{16,64})/i) || t.match(/^([a-f0-9]{16,64})$/i);
    return m ? m[1] : null;
  }

  async function confirmToken(t) {
    openSheet();
    await stopScanner();
    $('qrScanBox').style.display = 'none';
    q('title').textContent = 'Войти на другом устройстве?';
    q('sub').textContent = 'Разрешайте, только если это вы входите на своём устройстве.';
    try {
      var d = await post('/api/qr/describe', { token: t });
      var when = new Date(d.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      var c = q('confirm');
      c.innerHTML = '<div style="font-weight:700;color:var(--text-main);font-size:14.5px">' + esc(describeUa(d.userAgent)) + '</div>'
        + '<div style="font-size:12.5px;color:var(--text-muted);margin-top:3px">' + esc(d.ip || 'IP скрыт') + ' · QR создан в ' + esc(when) + '</div>';
      c.style.display = 'block';
      var allow = q('allow');
      allow.style.display = '';
      allow.disabled = false;
      allow.textContent = 'Разрешить вход';
      allow.onclick = async function () {
        allow.disabled = true;
        try {
          await post('/api/qr/authorize', { token: t });
          closeSheet();
          msg('Вход разрешён — устройство вошло в аккаунт');
        } catch (e) {
          allow.disabled = false;
          showError(e.message);
        }
      };
    } catch (e) {
      showError(e.message);
    }
  }

  window.scanQrForLogin = async function () {
    openSheet();
    try {
      await loadScannerLib();
      scanner = new window.Html5Qrcode('qrScanBox');
      var handled = false;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        function (text) {
          if (handled) return;
          var t = tokenFrom(text);
          if (!t) { showError('Это не QR-код входа XNight'); return; }
          handled = true;
          confirmToken(t);
        },
        function () { /* no code in this frame */ }
      );
    } catch (e) {
      var m = String(e && e.message || e || '');
      showError(/Permission|NotAllowed/i.test(m)
        ? 'Нет доступа к камере. Разрешите доступ в настройках браузера.'
        : (/NotFound|Requested device/i.test(m) ? 'Камера не найдена на этом устройстве.' : (m || 'Не удалось включить камеру')));
    }
  };

  // The phone's own camera app opens https://xnight.online/app#qr-login/<token>
  function handleDeepLink() {
    var t = tokenFrom(window.__xnInitialHash || location.hash);
    if (!t) return;
    window.__xnInitialHash = '';
    history.replaceState(null, '', location.pathname);
    var me = null;
    try { me = typeof window.getActiveSession === 'function' ? window.getActiveSession() : null; } catch (e) { /* ignore */ }
    if (!me) { msg('Войдите в аккаунт на этом устройстве, затем снова отсканируйте QR-код', true); return; }
    confirmToken(t);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(handleDeepLink, 600); });
  else setTimeout(handleDeepLink, 600);
})();
