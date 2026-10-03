'use strict';

/**
 * WebSocket layer.
 *
 * Two changes over the original broadcast-everything design:
 *   - the upgrade is authenticated with the same session token as HTTP, so a
 *     socket cannot claim an arbitrary handle;
 *   - direct messages are delivered only to the two parties involved instead of
 *     every connected browser.
 *
 * Unauthenticated sockets are still accepted (the login page opens one before
 * anybody is signed in) but they may not send anything that mutates state.
 */

const { WebSocketServer } = require('ws');

const config = require('./config');
const db = require('./db');
const helpers = require('./helpers');
const sessions = require('./sessions');
const { rewrite } = require('./extProxy');
const log = require('./log');

// login -> Set<WebSocket>
const byLogin = new Map();
const clients = new Set();

const HEARTBEAT_INTERVAL_MS = 30000;
// "Online" = an active tab sent a heartbeat recently (clients send one every 30s
// while visible). Matches the client-side window in isUserOnline().
const ONLINE_WINDOW_MS = 90 * 1000;

// Realtime invalidation revisions. A boot epoch prevents a restarted server
// from accidentally looking "up to date" to a client that cached counters
// from the previous process. Counters are deliberately in memory: persisted
// application state remains in database.json, while revisions only coordinate
// connected clients.
const REVISION_EPOCH = `${Date.now().toString(36)}-${process.pid}`;
const revisions = {
  users: 0,
  posts: 0,
  publics: 0,
  notifications: 0,
  shop: 0,
  xnight: 0,
  directMessages: 0,
  stories: 0,
};

// handle -> last seen (ms). Mirrors lastSeen without hammering the DB.
const presence = new Map();

function register(ws, login) {
  if (!login) return;
  ws.xnightLogin = login;
  if (!byLogin.has(login)) byLogin.set(login, new Set());
  byLogin.get(login).add(ws);
}

function unregister(ws) {
  const login = ws.xnightLogin;
  if (!login) return;
  const set = byLogin.get(login);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) byLogin.delete(login);
}

function send(ws, payload) {
  if (ws.readyState !== 1) return;
  try {
    ws.send(typeof payload === 'string' ? payload : rewrite(JSON.stringify(payload)));
  } catch (e) {
    clients.delete(ws);
  }
}

/** Sends to every connected socket. */
function broadcast(payload) {
  const text = typeof payload === 'string' ? payload : rewrite(JSON.stringify(payload));
  for (const ws of clients) send(ws, text);
}

/** Sends only to the listed handles (deduplicated). */
function sendToLogins(logins, payload) {
  const text = typeof payload === 'string' ? payload : rewrite(JSON.stringify(payload));
  const seen = new Set();
  for (const raw of logins) {
    const login = helpers.normHandle(raw);
    if (!login || seen.has(login)) continue;
    seen.add(login);
    const set = byLogin.get(login);
    if (!set) continue;
    for (const ws of set) send(ws, text);
  }
}

function revisionSnapshot() {
  return { epoch: REVISION_EPOCH, ...revisions };
}

/**
 * Broadcasts a tiny invalidation frame instead of pushing a whole database
 * section through WebSocket. Clients fetch only the affected record.
 */
function invalidate(section, detail = {}, options = {}) {
  if (!Object.prototype.hasOwnProperty.call(revisions, section)) return null;
  revisions[section] += 1;
  const payload = {
    type: 'data_changed',
    section,
    revision: revisions[section],
    epoch: REVISION_EPOCH,
    ...(detail && typeof detail === 'object' ? detail : {}),
  };

  if (Array.isArray(options.logins) && options.logins.length) {
    sendToLogins(options.logins, payload);
  } else {
    broadcast(payload);
  }
  return payload;
}

// ---------------------------------------------------------------------------
// Site-wide reload (settings / prices / casino open-closed changed)
// ---------------------------------------------------------------------------
let reloadTimer = null;
let reloadInfo = null;

/**
 * Asks every open page to reload. Debounced: an admin editing ten prices in a
 * row causes one reload, 2.5s after the last change.
 */
function forceReload(reason, by) {
  reloadInfo = { reason: String(reason || 'settings'), by: helpers.normHandle(by || '') };
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    const info = reloadInfo || {};
    reloadInfo = null;
    broadcast({ type: 'force_reload', reason: info.reason, by: info.by, at: Date.now() });
  }, 2500);
  if (typeof reloadTimer.unref === 'function') reloadTimer.unref();
}

/** Routes a direct message to sender and receiver only. */
function deliverDirectMessage(message) {
  const payload = rewrite(JSON.stringify({ type: 'direct_message', message }));
  if (config.privacy.scopeDirectMessages) {
    sendToLogins([message.sender, message.receiver || message.recipient], payload);
  } else {
    broadcast(payload);
  }
}

function deliverMessagesRead(sender, receiver) {
  const payload = JSON.stringify({ type: 'messages_read', sender, receiver });
  if (config.privacy.scopeDirectMessages) {
    sendToLogins([sender, receiver], payload);
  } else {
    broadcast(payload);
  }
}

// ---------------------------------------------------------------------------
// Presence
// ---------------------------------------------------------------------------
/** Logins that may watch `user`'s presence live; null = everyone. */
function presenceAudience(user) {
  const login = helpers.normHandle(user.login);
  if (helpers.presenceModeOf(user) === 'invisible') return [login];
  const who = helpers.getUserPrivacy(user).whoCanSeeOnline;
  if (who === 'nobody') return [login];
  if (who === 'friends') {
    const friends = (Array.isArray(user.following) ? user.following : [])
      .map((h) => helpers.findUserByLogin(h))
      .filter((f) => f && helpers.areFriends(user, f))
      .map((f) => helpers.normHandle(f.login));
    return [login, ...friends];
  }
  return null;
}

function announcePresence(login, payload) {
  const user = helpers.findUserByLogin(login);
  if (!user) return;
  const audience = presenceAudience(user);
  if (audience) sendToLogins(audience, payload);
  else broadcast(payload);
}

function socketCount(handle) {
  const set = byLogin.get(helpers.normHandle(handle));
  return set ? set.size : 0;
}

function recordOnline(handle, { announce = true } = {}) {
  const login = helpers.normHandle(handle);
  if (!login) return;

  const now = Date.now();
  presence.set(login, now);

  const user = helpers.findUserByLogin(login);
  if (user) {
    // Only persist every 30s; the in-memory map serves reads.
    if (now - (user.lastSeen || 0) > HEARTBEAT_INTERVAL_MS) {
      user.lastSeen = now;
    }
  }

  if (announce) {
    announcePresence(login, { type: 'user_heartbeat', userHandle: login, lastSeen: now });
  }
}

function recordOffline(handle) {
  const login = helpers.normHandle(handle);
  if (!login) return;

  presence.delete(login);
  const lastSeen = Date.now() - 5000;

  const user = helpers.findUserByLogin(login);
  if (user) {
    user.lastSeen = lastSeen;
    db.save();
  }

  announcePresence(login, { type: 'user_offline', userHandle: login, lastSeen });
}

function isOnline(handle) {
  const seen = presence.get(helpers.normHandle(handle));
  return Boolean(seen && (Date.now() - seen) < ONLINE_WINDOW_MS);
}

function onlineHandles() {
  const now = Date.now();
  const out = [];
  for (const [login, seen] of presence) {
    if (now - seen < ONLINE_WINDOW_MS) out.push(login);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Message handling
// ---------------------------------------------------------------------------
function handleMessage(ws, raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf-8'));
  } catch (e) {
    return;
  }
  if (!parsed || typeof parsed !== 'object') return;

  const type = parsed.type;

  // The socket's identity comes from the token presented at upgrade time. An
  // unauthenticated socket is read-only.
  const login = ws.xnightLogin;

  switch (type) {
    case 'auth': {
      // Late authentication: the page may connect before the user logs in.
      const resolved = sessions.resolve(parsed.token);
      if (resolved) {
        register(ws, helpers.normHandle(resolved.user.login));
        recordOnline(ws.xnightLogin);
        send(ws, { type: 'auth_ok', userHandle: ws.xnightLogin });
      } else {
        send(ws, { type: 'auth_error', error: 'invalid token' });
      }
      break;
    }

    case 'user_presence':
    case 'user_heartbeat':
    case 'heartbeat': {
      if (login) recordOnline(login);
      break;
    }

    case 'user_offline': {
      // Sent by a closing tab; other open tabs keep the account online.
      if (login && socketCount(login) <= 1) recordOffline(login);
      break;
    }

    case 'messages_read': {
      if (!login) break;
      // The receiver marks the sender's messages as read; a client may only do
      // this for its own inbox.
      const sender = helpers.normHandle(parsed.sender);
      const receiver = helpers.normHandle(parsed.receiver);
      if (!sender || !receiver || receiver !== login) break;

      const doc = db.get();
      let updated = false;
      for (const m of doc.directMessages) {
        if (helpers.normHandle(m.sender) === sender
          && helpers.normHandle(m.receiver) === receiver
          && !m.read) {
          m.read = true;
          updated = true;
        }
      }
      if (updated) db.save();
      deliverMessagesRead(sender, receiver);
      if (updated) {
        invalidate('directMessages', { participants: [sender, receiver], action: 'read' }, { logins: [sender, receiver] });
      }
      break;
    }

    case 'call': {
      // WebRTC signalling relay (offer/answer/ICE/ringing/hangup/reject/busy).
      // Nothing is stored; the server only forwards between two live users and
      // enforces bans and the callee's "who can message me" setting.
      if (!login) break;
      const to = helpers.normHandle(parsed.to);
      const call = parsed.call && typeof parsed.call === 'object' ? parsed.call : null;
      if (!to || !call || to === login) break;
      // Cap payload so a huge SDP/ICE blob cannot be used to flood a peer.
      let encoded;
      try { encoded = JSON.stringify(call); } catch (e) { break; }
      if (encoded.length > 64 * 1024) break;
      const caller = helpers.findUserByLogin(login);
      const callee = helpers.findUserByLogin(to);
      if (!caller || !callee || caller.isBanned || callee.isBanned) break;
      // Only gate the opening signals; mid-call ICE/hangup must always pass so a
      // call can be ended cleanly.
      const opening = call.kind === 'offer' || call.kind === 'ringing';
      if (opening) {
        const cBlocked = Array.isArray(caller.blocked) ? caller.blocked.map(helpers.normHandle) : [];
        const eBlocked = Array.isArray(callee.blocked) ? callee.blocked.map(helpers.normHandle) : [];
        if (cBlocked.includes(to) || eBlocked.includes(login)) {
          sendToLogins([login], { type: 'call', from: to, call: { kind: 'reject', callId: call.callId, reason: 'blocked' } });
          break;
        }
        const privacy = helpers.getUserPrivacy(callee);
        if (privacy.whoCanMessage === 'nobody') {
          sendToLogins([login], { type: 'call', from: to, call: { kind: 'reject', callId: call.callId, reason: 'privacy' } });
          break;
        }
        if (privacy.whoCanMessage === 'friends' && !helpers.areFriends(caller, callee)) {
          sendToLogins([login], { type: 'call', from: to, call: { kind: 'reject', callId: call.callId, reason: 'privacy' } });
          break;
        }
      }
      recordOnline(login, { announce: false });
      sendToLogins([to], { type: 'call', from: login, call });
      break;
    }

    case 'direct_message': {
      // Messages are stored and delivered by POST /api/send_message only,
      // which checks bans, privacy ("who can message me") and rate limits.
      // The client sends both; the socket copy only marks the sender online.
      if (login) recordOnline(login, { announce: false });
      break;
    }

    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
function setup(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    clients.add(ws);
    ws.isAlive = true;

    // Token may arrive as ?token= on the upgrade URL or via a later `auth` frame.
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const token = parsed.searchParams.get('token') || parsed.searchParams.get('sessionToken');
      if (token) {
        const resolved = sessions.resolve(String(token));
        if (resolved) {
          register(ws, helpers.normHandle(resolved.user.login));
          recordOnline(ws.xnightLogin);
        }
      }
    } catch (e) { /* ignore malformed upgrade URLs */ }

    // Pages compare this with the epoch they saw first: a new one means the
    // server restarted (usually a deploy) and they reload to pick up the code.
    send(ws, { type: 'hello', epoch: REVISION_EPOCH });

    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data) => {
      try {
        handleMessage(ws, data);
      } catch (e) {
        log.error(`ws: handler failed: ${e.message}`);
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      const login = ws.xnightLogin;
      unregister(ws);
      // Only mark offline when the account has no other open socket.
      if (login && !byLogin.has(login)) recordOffline(login);
    });

    ws.on('error', () => {
      clients.delete(ws);
      const login = ws.xnightLogin;
      unregister(ws);
      if (login && !byLogin.has(login)) recordOffline(login);
    });
  });

  // Drop half-open sockets so presence does not go stale.
  const interval = setInterval(() => {
    for (const ws of clients) {
      if (ws.isAlive === false) {
        try { ws.terminate(); } catch (e) { /* ignore */ }
        clients.delete(ws);
        const login = ws.xnightLogin;
        unregister(ws);
        // A dropped connection (sleep, lost network) must not leave the user "online".
        if (login && !byLogin.has(login)) recordOffline(login);
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch (e) { /* ignore */ }
    }
  }, HEARTBEAT_INTERVAL_MS);
  if (typeof interval.unref === 'function') interval.unref();

  wss.on('close', () => clearInterval(interval));
  return wss;
}

function stats() {
  return {
    activeConnections: clients.size,
    authenticatedConnections: [...clients].filter((ws) => ws.xnightLogin).length,
    distinctUsers: byLogin.size,
    onlineHandles: onlineHandles().length,
  };
}

module.exports = {
  setup,
  broadcast,
  sendToLogins,
  invalidate,
  revisionSnapshot,
  deliverDirectMessage,
  deliverMessagesRead,
  recordOnline,
  recordOffline,
  isOnline,
  onlineHandles,
  socketCount,
  forceReload,
  announcePresence,
  stats,
  clients,
  presence,
};
