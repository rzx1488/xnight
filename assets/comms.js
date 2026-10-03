/**
 * Voice messages and calls in direct messages.
 *
 *  - Voice: a mic button in the chat composer records audio (MediaRecorder),
 *    sends it as a DM with an `audio` data URI; bubbles render a compact player
 *    (window.xnVoiceHtml, called from the message templates in app.html).
 *  - Calls: audio/video buttons in the chat header. WebRTC peer-to-peer; the
 *    offer/answer/ICE are relayed over the existing WebSocket (window.xnWsSend
 *    to send, the 'xn:call' event to receive). Signalling is never stored.
 *
 * Both reuse the app's globals: getActiveSession, getDirectMessages,
 * saveDirectMessages, appendMessageToChat, activeDirectChatPartner.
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
  var partner = function () {
    var box = document.getElementById('chatMessagesBox');
    var p = box ? box.getAttribute('data-partner') : (window.activeDirectChatPartner || '');
    return p ? String(p).toLowerCase() : '';
  };
  var FALLBACK_ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
  var iceCache = null; // { at, cfg }
  async function getIce() {
    if (iceCache && Date.now() - iceCache.at < 5 * 60 * 1000) return iceCache.cfg;
    try {
      var res = await fetch('/api/turn');
      var d = await res.json();
      if (res.ok && d && Array.isArray(d.iceServers) && d.iceServers.length) {
        iceCache = { at: Date.now(), cfg: { iceServers: d.iceServers } };
        return iceCache.cfg;
      }
    } catch (e) {}
    return FALLBACK_ICE;
  }

  function fmtDur(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  // ============================================================ voice bubble
  window.xnVoiceHtml = function (m) {
    if (!m || !m.audio) return '';
    var dur = m.audioMs ? fmtDur(m.audioMs) : '';
    return '<div class="xn-voice" data-dur="' + esc(dur) + '">'
      + '<button type="button" class="xn-voice-play" aria-label="Воспроизвести" onclick="XNightComms.toggleVoice(this)">'
      + '<svg viewBox="0 0 24 24" class="xn-ic-play"><path d="M8 5v14l11-7z"/></svg>'
      + '<svg viewBox="0 0 24 24" class="xn-ic-pause"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg></button>'
      + '<span class="xn-voice-track"><i></i></span>'
      + '<span class="xn-voice-time">' + (dur || '0:00') + '</span>'
      + '<audio preload="metadata" src="' + esc(m.audio) + '"></audio></div>';
  };

  var playing = null;
  function toggleVoice(btn) {
    var wrap = btn.closest('.xn-voice');
    var audio = wrap.querySelector('audio');
    var track = wrap.querySelector('.xn-voice-track i');
    var time = wrap.querySelector('.xn-voice-time');
    if (audio.paused) {
      if (playing && playing !== audio) { try { playing.pause(); } catch (e) {} }
      playing = audio;
      audio.onended = function () { wrap.classList.remove('is-playing'); track.style.width = '0%'; time.textContent = wrap.dataset.dur || '0:00'; };
      audio.ontimeupdate = function () {
        if (audio.duration) track.style.width = (audio.currentTime / audio.duration * 100) + '%';
        time.textContent = fmtDur(audio.currentTime * 1000);
      };
      audio.play().then(function () { wrap.classList.add('is-playing'); }).catch(function () { msg('Не удалось воспроизвести', true); });
    } else {
      audio.pause();
      wrap.classList.remove('is-playing');
    }
  }

  // ============================================================ voice record
  var rec = null; // { mr, chunks, startedAt, stream }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onerror = function () { reject(new Error('read')); };
      r.onload = function () { resolve(r.result); };
      r.readAsDataURL(blob);
    });
  }

  function pickMime() {
    var want = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < want.length; i++) {
      try { if (window.MediaRecorder && MediaRecorder.isTypeSupported(want[i])) return want[i]; } catch (e) {}
    }
    return '';
  }

  async function startRecording(btn) {
    if (rec) return;
    if (!navigator.mediaDevices || !window.MediaRecorder) { msg('Запись не поддерживается этим браузером', true); return; }
    var stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { msg('Нет доступа к микрофону', true); return; }
    var mime = pickMime();
    var mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec = { mr: mr, chunks: [], startedAt: Date.now(), stream: stream };
    mr.ondataavailable = function (e) { if (e.data && e.data.size) rec.chunks.push(e.data); };
    mr.onstop = finishRecording;
    mr.start();
    btn.classList.add('is-recording');
    showRecBar();
  }

  function stopRecording(send) {
    if (!rec) return;
    rec.send = send !== false;
    try { rec.mr.stop(); } catch (e) {}
  }

  async function finishRecording() {
    var r = rec; rec = null;
    try { r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    hideRecBar();
    document.querySelectorAll('.xn-mic-btn.is-recording').forEach(function (b) { b.classList.remove('is-recording'); });
    if (!r.send) return;
    var ms = Date.now() - r.startedAt;
    if (ms < 700 || !r.chunks.length) { msg('Слишком коротко'); return; }
    var blob = new Blob(r.chunks, { type: r.chunks[0].type || 'audio/webm' });
    if (blob.size > 12 * 1024 * 1024) { msg('Голосовое слишком длинное', true); return; }
    var dataUrl;
    try { dataUrl = await blobToDataUrl(blob); } catch (e) { msg('Не удалось сохранить запись', true); return; }
    sendVoice(dataUrl, ms);
  }

  function sendVoice(audio, ms) {
    var to = partner();
    var who = me();
    if (!to || !who) return;
    var nowTs = Date.now();
    var newMsg = {
      id: nowTs,
      sender: who.login.toLowerCase(),
      receiver: to,
      text: '',
      image: null,
      audio: audio,
      audioMs: ms,
      read: false,
      timestamp: nowTs,
    };
    try {
      var list = window.getDirectMessages ? window.getDirectMessages() : [];
      list.push(newMsg);
      if (window.saveDirectMessages) window.saveDirectMessages(list);
      if (window.appendMessageToChat) window.appendMessageToChat(newMsg);
    } catch (e) {}
    window.xnWsSend && window.xnWsSend({ type: 'direct_message', message: newMsg });
    var token = localStorage.getItem('xnight_token') || sessionStorage.getItem('xnight_token') || '';
    fetch('/api/send_message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(newMsg),
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && !d.success && d.error) {
        msg(d.error, true);
        try {
          var all = window.getDirectMessages().filter(function (m2) { return String(m2.id) !== String(newMsg.id); });
          window.saveDirectMessages(all);
          var el = document.querySelector('[data-msg-id="' + newMsg.id + '"]');
          if (el) el.remove();
        } catch (e) {}
      }
    }).catch(function () {});
  }

  // Recording status bar over the composer.
  function showRecBar() {
    var bar = document.querySelector('.chat-input-bar');
    if (!bar || document.getElementById('xnRecBar')) return;
    var el = document.createElement('div');
    el.id = 'xnRecBar';
    el.className = 'xn-recbar';
    el.innerHTML = '<span class="xn-rec-dot"></span><span class="xn-rec-time" data-t>0:00</span>'
      + '<span class="xn-rec-hint">Идёт запись…</span>'
      + '<button type="button" class="xn-rec-cancel">Отмена</button>'
      + '<button type="button" class="xn-rec-send">Отправить</button>';
    bar.appendChild(el);
    var t0 = Date.now();
    el._timer = setInterval(function () { var tEl = el.querySelector('[data-t]'); if (tEl) tEl.textContent = fmtDur(Date.now() - t0); }, 250);
    el.querySelector('.xn-rec-cancel').onclick = function () { stopRecording(false); };
    el.querySelector('.xn-rec-send').onclick = function () { stopRecording(true); };
  }
  function hideRecBar() {
    var el = document.getElementById('xnRecBar');
    if (el) { clearInterval(el._timer); el.remove(); }
  }

  function injectComposer() {
    var bar = document.querySelector('.chat-input-bar');
    if (!bar || bar.querySelector('.xn-mic-btn')) return;
    var sendBtn = bar.querySelector('.tweet-post-btn');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xn-mic-btn';
    btn.title = 'Голосовое сообщение';
    btn.setAttribute('aria-label', 'Записать голосовое');
    btn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><line x1="12" y1="19" x2="12" y2="22"/></svg>';
    btn.onclick = function () { if (rec) stopRecording(true); else startRecording(btn); };
    if (sendBtn) bar.insertBefore(btn, sendBtn); else bar.appendChild(btn);
  }

  // ================================================================= calls
  var call = null; // active call state

  function injectCallButtons() {
    var header = document.querySelector('.comments-header-bar');
    if (!header || header.querySelector('.xn-call-btns')) return;
    if (partner() === myLogin()) return; // no calling Saved Messages
    var spacer = header.querySelector('div[style*="width: 60px"]');
    var wrap = document.createElement('div');
    wrap.className = 'xn-call-btns';
    wrap.innerHTML = '<button type="button" class="xn-call-btn" data-kind="audio" title="Аудиозвонок" aria-label="Аудиозвонок"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg></button>'
      + '<button type="button" class="xn-call-btn" data-kind="video" title="Видеозвонок" aria-label="Видеозвонок"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg></button>';
    if (spacer) spacer.replaceWith(wrap); else header.appendChild(wrap);
    wrap.querySelectorAll('.xn-call-btn').forEach(function (b) {
      b.onclick = function () { startCall(partner(), b.dataset.kind); };
    });
    // Block / unblock the person you are chatting with.
    if (typeof window.xnToggleBlock === 'function') {
      var bl = document.createElement('button');
      bl.type = 'button';
      bl.className = 'xn-call-btn xn-block-btn';
      bl.title = 'Заблокировать';
      bl.setAttribute('aria-label', 'Заблокировать');
      bl.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/></svg>';
      bl.onclick = function () { window.xnToggleBlock(partner()); };
      wrap.appendChild(bl);
    }
  }

  function overlay() {
    var el = document.getElementById('xnCallOverlay');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'xnCallOverlay';
    el.className = 'xn-call-overlay';
    el.innerHTML = '<div class="xn-call-card">'
      + '<video class="xn-call-remote" autoplay playsinline></video>'
      + '<video class="xn-call-local" autoplay playsinline muted></video>'
      + '<div class="xn-call-top"><div class="xn-call-ava" data-c="ava"></div><div class="xn-call-who"><b data-c="name"></b><small data-c="state"></small></div></div>'
      + '<div class="xn-call-actions" data-c="actions"></div>'
      + '</div>';
    document.body.appendChild(el);
    return el;
  }

  function setState(text) { var s = overlay().querySelector('[data-c="state"]'); if (s) s.textContent = text; }

  function showCallUI(peer, kind, mode) {
    var el = overlay();
    el.style.display = 'flex';
    el.classList.toggle('is-video', kind === 'video');
    var u = (window.findUserByLogin && window.findUserByLogin(peer)) || { login: peer, name: peer };
    el.querySelector('[data-c="name"]').textContent = (u && u.name) || peer;
    var ava = el.querySelector('[data-c="ava"]');
    ava.innerHTML = window.getUserAvatarHtml ? window.getUserAvatarHtml(u, 72)
      : '<div class="xn-call-letter">' + esc((peer[0] || '?').toUpperCase()) + '</div>';
    var actions = el.querySelector('[data-c="actions"]');
    if (mode === 'incoming') {
      setState((kind === 'video' ? 'Видеозвонок' : 'Входящий звонок') + '…');
      actions.innerHTML = '<button class="xn-call-accept" data-a="accept">Принять</button><button class="xn-call-hangup" data-a="decline">Отклонить</button>';
      actions.querySelector('[data-a="accept"]').onclick = acceptCall;
      actions.querySelector('[data-a="decline"]').onclick = function () { declineIncoming(); };
    } else {
      setState('Звоним…');
      actions.innerHTML = '<button class="xn-call-mute" data-a="mute" title="Микрофон">🎙</button>'
        + (kind === 'video' ? '<button class="xn-call-cam" data-a="cam" title="Камера">📷</button>' : '')
        + '<button class="xn-call-hangup" data-a="hangup">Завершить</button>';
      actions.querySelector('[data-a="hangup"]').onclick = function () { endCall('hangup'); };
      var mb = actions.querySelector('[data-a="mute"]'); if (mb) mb.onclick = toggleMute;
      var cb = actions.querySelector('[data-a="cam"]'); if (cb) cb.onclick = toggleCam;
    }
  }

  function inCallActions(kind) {
    var actions = overlay().querySelector('[data-c="actions"]');
    actions.innerHTML = '<button class="xn-call-mute" data-a="mute" title="Микрофон">🎙</button>'
      + (kind === 'video' ? '<button class="xn-call-cam" data-a="cam" title="Камера">📷</button>' : '')
      + '<button class="xn-call-hangup" data-a="hangup">Завершить</button>';
    actions.querySelector('[data-a="hangup"]').onclick = function () { endCall('hangup'); };
    var mb = actions.querySelector('[data-a="mute"]'); if (mb) mb.onclick = toggleMute;
    var cb = actions.querySelector('[data-a="cam"]'); if (cb) cb.onclick = toggleCam;
  }

  function hideCallUI() {
    var el = document.getElementById('xnCallOverlay');
    if (el) el.style.display = 'none';
  }

  async function getMedia(kind) {
    return navigator.mediaDevices.getUserMedia(kind === 'video' ? { audio: true, video: { facingMode: 'user' } } : { audio: true });
  }

  function newPeer(peer, kind, callId, ice) {
    var pc = new RTCPeerConnection(ice || FALLBACK_ICE);
    pc.onicecandidate = function (e) {
      if (e.candidate) window.xnWsSend && window.xnWsSend({ type: 'call', to: peer, call: { kind: 'ice', callId: callId, candidate: e.candidate } });
    };
    pc.ontrack = function (e) {
      var rv = overlay().querySelector('.xn-call-remote');
      if (rv && e.streams && e.streams[0]) { rv.srcObject = e.streams[0]; }
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === 'connected') setState('На связи');
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') endCall('failed');
    };
    return pc;
  }

  async function startCall(peer, kind) {
    if (!peer || call) return;
    if (!navigator.mediaDevices || !window.RTCPeerConnection) { msg('Звонки не поддерживаются этим браузером', true); return; }
    var callId = 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    var stream;
    try { stream = await getMedia(kind); } catch (e) { msg(kind === 'video' ? 'Нет доступа к камере/микрофону' : 'Нет доступа к микрофону', true); return; }
    call = { peer: peer, kind: kind, callId: callId, role: 'caller', stream: stream, pc: null, pendingIce: [] };
    showCallUI(peer, kind, 'outgoing');
    attachLocal(stream, kind);
    var ice = await getIce();
    var pc = newPeer(peer, kind, callId, ice);
    call.pc = pc;
    stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
    var offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    window.xnWsSend && window.xnWsSend({ type: 'call', to: peer, call: { kind: 'offer', callId: callId, media: kind, sdp: pc.localDescription } });
    call.timeout = setTimeout(function () { if (call && call.pc && call.pc.connectionState !== 'connected') endCall('timeout'); }, 45000);
  }

  function attachLocal(stream, kind) {
    if (kind !== 'video') return;
    var lv = overlay().querySelector('.xn-call-local');
    if (lv) { lv.srcObject = stream; lv.style.display = 'block'; }
  }

  var incoming = null; // { peer, kind, callId, sdp }
  var earlyIce = []; // ICE from the caller that arrives before we accept

  function onOffer(from, c) {
    if (call) { // busy
      window.xnWsSend && window.xnWsSend({ type: 'call', to: from, call: { kind: 'busy', callId: c.callId } });
      return;
    }
    incoming = { peer: from, kind: c.media === 'video' ? 'video' : 'audio', callId: c.callId, sdp: c.sdp };
    earlyIce = [];
    showCallUI(from, incoming.kind, 'incoming');
    try { playRing(); } catch (e) {}
  }

  async function acceptCall() {
    if (!incoming) return;
    var inc = incoming; incoming = null; stopRing();
    var stream;
    try { stream = await getMedia(inc.kind); } catch (e) { msg('Нет доступа к устройствам', true); declineViaId(inc.peer, inc.callId); hideCallUI(); return; }
    call = { peer: inc.peer, kind: inc.kind, callId: inc.callId, role: 'callee', stream: stream, pc: null, pendingIce: [] };
    attachLocal(stream, inc.kind);
    inCallActions(inc.kind);
    setState('Соединение…');
    var ice = await getIce();
    var pc = newPeer(inc.peer, inc.kind, inc.callId, ice);
    call.pc = pc;
    // Candidates that arrived while the call was ringing are applied now.
    call.pendingIce = earlyIce.slice();
    earlyIce = [];
    stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
    await pc.setRemoteDescription(new RTCSessionDescription(inc.sdp));
    flushIce();
    var answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    window.xnWsSend && window.xnWsSend({ type: 'call', to: inc.peer, call: { kind: 'answer', callId: inc.callId, sdp: pc.localDescription } });
  }

  async function onAnswer(c) {
    if (!call || call.callId !== c.callId || !call.pc) return;
    try { await call.pc.setRemoteDescription(new RTCSessionDescription(c.sdp)); flushIce(); } catch (e) {}
  }

  function onIce(c) {
    var cand = c.candidate;
    if (!cand) return;
    if (call && call.callId === c.callId && call.pc && call.pc.remoteDescription) {
      call.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(function () {});
    } else if (call && call.callId === c.callId) {
      call.pendingIce.push(cand);
    } else if (incoming && incoming.callId === c.callId) {
      // Ringing but not accepted yet — keep the caller's candidates for later.
      earlyIce.push(cand);
    }
  }
  function flushIce() {
    if (!call || !call.pc) return;
    call.pendingIce.forEach(function (cand) { call.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(function () {}); });
    call.pendingIce = [];
  }

  function declineIncoming() {
    if (!incoming) return;
    declineViaId(incoming.peer, incoming.callId);
    stopRing();
    incoming = null;
    hideCallUI();
  }
  function declineViaId(peer, callId) {
    window.xnWsSend && window.xnWsSend({ type: 'call', to: peer, call: { kind: 'reject', callId: callId } });
  }

  function endCall(reason) {
    stopRing();
    if (call) {
      if (call.timeout) clearTimeout(call.timeout);
      window.xnWsSend && window.xnWsSend({ type: 'call', to: call.peer, call: { kind: 'hangup', callId: call.callId } });
      cleanup();
    }
    hideCallUI();
    if (reason === 'timeout') msg('Нет ответа');
    if (reason === 'failed') msg('Связь прервалась', true);
  }

  function remoteEnded() {
    stopRing();
    if (incoming) { incoming = null; }
    if (call) cleanup();
    hideCallUI();
  }

  function cleanup() {
    if (!call) return;
    try { call.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    try { if (call.pc) call.pc.close(); } catch (e) {}
    call = null;
  }

  function toggleMute() {
    if (!call) return;
    var on = false;
    call.stream.getAudioTracks().forEach(function (t) { t.enabled = !t.enabled; on = !t.enabled; });
    var b = overlay().querySelector('[data-a="mute"]'); if (b) b.classList.toggle('is-off', on);
  }
  function toggleCam() {
    if (!call) return;
    var on = false;
    call.stream.getVideoTracks().forEach(function (t) { t.enabled = !t.enabled; on = !t.enabled; });
    var b = overlay().querySelector('[data-a="cam"]'); if (b) b.classList.toggle('is-off', on);
  }

  // Simple ring tone via WebAudio (no asset needed).
  var ringTimer = null; var actx = null;
  function playRing() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var beep = function () {
        var o = actx.createOscillator(); var g = actx.createGain();
        o.frequency.value = 480; o.connect(g); g.connect(actx.destination);
        g.gain.setValueAtTime(0.0001, actx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.15, actx.currentTime + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.6);
        o.start(); o.stop(actx.currentTime + 0.65);
      };
      beep(); ringTimer = setInterval(beep, 2000);
    } catch (e) {}
  }
  function stopRing() { if (ringTimer) { clearInterval(ringTimer); ringTimer = null; } }

  function onSignal(data) {
    var from = String(data.from || '').toLowerCase();
    var c = data.call || {};
    if (!from || !c.kind) return;
    switch (c.kind) {
      case 'offer': onOffer(from, c); break;
      case 'answer': onAnswer(c); break;
      case 'ice': onIce(c); break;
      case 'hangup': remoteEnded(); break;
      case 'reject': if (call || incoming) { msg('Звонок отклонён'); remoteEnded(); } break;
      case 'busy': if (call) { msg('Абонент занят'); remoteEnded(); } break;
      default: break;
    }
  }

  // ================================================================= boot
  var queued = false;
  var obs = new MutationObserver(function () {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; injectComposer(); injectCallButtons(); }, 90);
  });

  function init() {
    window.addEventListener('xn:call', function (e) { if (e.detail) onSignal(e.detail); });
    injectComposer();
    injectCallButtons();
    obs.observe(document.body, { childList: true, subtree: true });
  }

  window.XNightComms = { toggleVoice: toggleVoice };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
