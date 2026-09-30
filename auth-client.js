/**
 * XNight session-token client shim.
 *
 * The application markup is untouched: this file adapts the existing front-end
 * to token-based authentication by wrapping the browser primitives it already
 * uses. Load it before the application scripts.
 *
 * Responsibilities:
 *   1. attach the session token to every /api/ request;
 *   2. capture a token from any response that establishes a session;
 *   3. keep the token out of `xnight_active_session`, which the app overwrites
 *      wholesale every few seconds;
 *   4. sign the user out when the server reports 401;
 *   5. carry the token on sendBeacon and WebSocket, which cannot send headers.
 */
(function () {
  'use strict';

  var TOKEN_KEY = 'xnight_session_token';
  var SESSION_KEY = 'xnight_active_session';
  var HEADER = 'x-session-token';

  // -------------------------------------------------------------------------
  // Token storage
  // -------------------------------------------------------------------------
  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || null;
    } catch (e) {
      return null;
    }
  }

  function setToken(token) {
    if (!token) return;
    try {
      localStorage.setItem(TOKEN_KEY, token);
    } catch (e) { /* storage full or blocked */ }
  }

  function clearToken() {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }

  function clearSession() {
    clearToken();
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (e) { /* ignore */ }
  }

  window.XNightAuth = {
    getToken: getToken,
    setToken: setToken,
    clearToken: clearToken,
    clearSession: clearSession,
  };

  // -------------------------------------------------------------------------
  // Migration: a stored user without a token cannot talk to the API, so send
  // that visitor back to the login screen once instead of leaving them with a
  // dashboard where every request fails.
  // -------------------------------------------------------------------------
  (function migrate() {
    var hasSession = false;
    try {
      hasSession = Boolean(localStorage.getItem(SESSION_KEY));
    } catch (e) {
      return;
    }
    if (hasSession && !getToken()) {
      try {
        localStorage.removeItem(SESSION_KEY);
      } catch (e) { /* ignore */ }
    }
  }());

  function isApiUrl(url) {
    if (typeof url !== 'string') return false;
    if (url.indexOf('/api/') === 0) return true;
    // Absolute URL pointing at our own origin.
    if (url.indexOf('http') === 0) {
      try {
        var parsed = new URL(url);
        return parsed.origin === window.location.origin
          && parsed.pathname.indexOf('/api/') === 0;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  function urlOf(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.url === 'string') return input.url;
    return '';
  }

  // -------------------------------------------------------------------------
  // Sign-out handling
  // -------------------------------------------------------------------------
  var signingOut = false;

  function handleUnauthorized() {
    // Only a caller that actually presented a token can have it rejected.
    // Background pollers keep running on the login screen and legitimately
    // receive 401 there; treating those as an expired session would reload the
    // page in a loop.
    if (!getToken()) {
      clearToken();
      return;
    }
    if (signingOut) return;
    signingOut = true;

    clearSession();

    // The login screen is what the app renders when no session is present, so
    // a reload is only needed if we are somewhere else.
    try {
      var onAppRoute = window.location.pathname === '/app'
        || window.location.pathname === '/login'
        || window.location.pathname === '/';
      if (onAppRoute) {
        window.location.reload();
      } else {
        window.location.replace('/app');
      }
    } catch (e) {
      try {
        window.location.reload();
      } catch (e2) { /* nothing else we can do */ }
    }
  }

  // -------------------------------------------------------------------------
  // fetch
  // -------------------------------------------------------------------------
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;

  if (nativeFetch) {
    window.fetch = function (input, init) {
      var url = urlOf(input);

      if (!isApiUrl(url)) {
        return nativeFetch(input, init);
      }

      var options = init ? Object.assign({}, init) : {};
      var token = getToken();

      if (token) {
        // Normalise whatever header form the call site used.
        var headers = new Headers(options.headers || (typeof input === 'object' && input.headers) || {});
        if (!headers.has(HEADER)) headers.set(HEADER, token);
        options.headers = headers;
      }

      return nativeFetch(typeof input === 'object' && input.url ? input.url : input, options)
        .then(function (response) {
          if (response.status === 401) {
            handleUnauthorized();
            return response;
          }

          // Capture a token from any response that establishes a session.
          var contentType = response.headers.get('content-type') || '';
          if (contentType.indexOf('application/json') === -1) return response;

          var clone = response.clone();
          return clone.json().then(function (data) {
            if (data && typeof data.token === 'string' && data.token.length > 20) {
              setToken(data.token);
            }
            return response;
          }).catch(function () {
            return response;
          });
        });
    };
  }

  // -------------------------------------------------------------------------
  // sendBeacon — cannot carry headers, so the token travels in the body.
  // -------------------------------------------------------------------------
  if (navigator.sendBeacon) {
    var nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      if (!isApiUrl(url)) return nativeBeacon(url, data);

      var token = getToken();
      if (!token) return nativeBeacon(url, data);

      var payload = data;
      try {
        var parsed = typeof data === 'string' ? JSON.parse(data) : {};
        parsed.sessionToken = token;
        payload = JSON.stringify(parsed);
      } catch (e) {
        payload = JSON.stringify({ sessionToken: token });
      }
      return nativeBeacon(url, payload);
    };
  }

  // -------------------------------------------------------------------------
  // Site-wide reload: after a deploy (server epoch changed) or when an admin
  // changes site settings (casino open/closed, prices…), every page reloads.
  // -------------------------------------------------------------------------
  var EPOCH_KEY = 'xnight_server_epoch';
  var reloadPending = false;

  function currentLogin() {
    try {
      var s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
      return s && s.login ? String(s.login).toLowerCase().replace(/^@+/, '') : '';
    } catch (e) { return ''; }
  }

  function isTyping() {
    var el = document.activeElement;
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    var editable = tag === 'textarea' || (tag === 'input' && /^(text|search|email|number|password|tel|url)?$/i.test(el.type || '')) || el.isContentEditable;
    return Boolean(editable && (el.value || el.textContent || '').trim());
  }

  function showReloadNotice() {
    try {
      if (document.getElementById('xnReloadNotice')) return;
      var n = document.createElement('div');
      n.id = 'xnReloadNotice';
      n.setAttribute('role', 'status');
      n.textContent = 'Сайт обновился — перезагружаем страницу…';
      n.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;'
        + 'padding:12px 18px;border-radius:999px;background:#8b7bff;color:#0b0918;font:600 14px/1.2 Inter,system-ui,sans-serif;'
        + 'box-shadow:0 12px 40px -10px rgba(0,0,0,.6);';
      (document.body || document.documentElement).appendChild(n);
    } catch (e) { /* ignore */ }
  }

  function scheduleReload() {
    if (reloadPending) return;
    reloadPending = true;
    showReloadNotice();
    var waited = 0;
    (function attempt() {
      // Do not throw away a half-written message: wait up to 20s for typing to stop.
      if (isTyping() && waited < 20000) { waited += 1000; return setTimeout(attempt, 1000); }
      try { location.reload(); } catch (e) { /* ignore */ }
    })();
  }

  function onServerFrame(ev) {
    var d;
    try { d = JSON.parse(ev.data); } catch (e) { return; }
    if (!d || typeof d.type !== 'string') return;
    if (d.type === 'hello' && d.epoch) {
      var seen = null;
      try { seen = sessionStorage.getItem(EPOCH_KEY); sessionStorage.setItem(EPOCH_KEY, String(d.epoch)); } catch (e) { /* ignore */ }
      if (seen && seen !== String(d.epoch)) setTimeout(scheduleReload, 800 + Math.floor(Math.random() * 3000));
    } else if (d.type === 'force_reload') {
      // The admin who made the change, and the casino admin panel itself, keep working.
      if (d.by && d.by === currentLogin()) return;
      if (/^\/casino\/admin/.test(location.pathname)) return;
      setTimeout(scheduleReload, Math.floor(Math.random() * 3000));
    }
  }

  // -------------------------------------------------------------------------
  // WebSocket — the token goes on the upgrade URL.
  // -------------------------------------------------------------------------
  if (window.WebSocket) {
    var NativeWebSocket = window.WebSocket;

    function PatchedWebSocket(url, protocols) {
      var target = url;
      try {
        if (typeof url === 'string' && url.indexOf('/ws') !== -1 && url.indexOf('token=') === -1) {
          var token = getToken();
          if (token) {
            target += (url.indexOf('?') === -1 ? '?' : '&')
              + 'token=' + encodeURIComponent(token);
          }
        }
      } catch (e) { /* fall through with the original URL */ }

      var socket = protocols === undefined
        ? new NativeWebSocket(target)
        : new NativeWebSocket(target, protocols);

      if (typeof url === 'string' && url.indexOf('/ws') !== -1) {
        socket.addEventListener('message', onServerFrame);
      }

      // If the token arrived after the socket opened, authenticate inline.
      socket.addEventListener('open', function () {
        try {
          if (target.indexOf('token=') === -1) {
            var late = getToken();
            if (late) socket.send(JSON.stringify({ type: 'auth', token: late }));
          }
        } catch (e) { /* ignore */ }
      });

      return socket;
    }

    PatchedWebSocket.prototype = NativeWebSocket.prototype;
    PatchedWebSocket.CONNECTING = NativeWebSocket.CONNECTING;
    PatchedWebSocket.OPEN = NativeWebSocket.OPEN;
    PatchedWebSocket.CLOSING = NativeWebSocket.CLOSING;
    PatchedWebSocket.CLOSED = NativeWebSocket.CLOSED;

    window.WebSocket = PatchedWebSocket;
  }
}());
