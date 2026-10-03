'use strict';

/**
 * Support: users write to the @support account like any direct message;
 * site admins read and answer those conversations from the admin panel
 * (routes/admin.js, /api/admin/support/*) as @support.
 */
const db = require('./db');
const helpers = require('./helpers');
const cryptoUtil = require('./crypto');
const log = require('./log');

const SUPPORT_LOGIN = 'support';

/** Creates the @support account once; it has no usable password. */
function ensureSupportUser() {
  const doc = db.get();
  const existing = helpers.findUserByLogin(SUPPORT_LOGIN);
  if (existing) {
    if (!existing.isSupport) log.warn('support: @support belongs to a regular account; support inbox disabled');
    return existing.isSupport ? existing : null;
  }
  const now = Date.now();
  const user = {
    id: now,
    login: SUPPORT_LOGIN,
    name: 'Поддержка XNight',
    email: '',
    password: cryptoUtil.hashPassword(cryptoUtil.randomHex(32)),
    bio: 'Официальная поддержка XNight. Напишите нам — ответим здесь.',
    isVerified: true,
    isSupport: true,
    following: [],
    followers: [],
    aliases: [],
    nftUsernames: [],
    customBadges: [],
    receivedGifts: [],
    inventory: [],
    points: 0,
    createdAt: new Date(now).toISOString(),
    lastSeen: now,
  };
  doc.users.push(user);
  db.save();
  log.info('support: created @support');
  return user;
}

const isSupportLogin = (h) => helpers.normHandle(h) === SUPPORT_LOGIN;

function messagesWith(login) {
  const doc = db.get();
  const who = helpers.normHandle(login);
  return doc.directMessages.filter((m) => {
    const a = helpers.normHandle(m.sender);
    const b = helpers.normHandle(m.receiver || m.recipient);
    return (a === SUPPORT_LOGIN && b === who) || (a === who && b === SUPPORT_LOGIN);
  });
}

// Ticket status (open/closed) per user conversation with support.
function tickets() {
  const doc = db.get();
  if (!doc.supportTickets || typeof doc.supportTickets !== 'object') doc.supportTickets = {};
  return doc.supportTickets;
}

function ticketStatus(login) {
  const t = tickets()[helpers.normHandle(login)];
  return t && t.status === 'closed' ? 'closed' : 'open';
}

function setTicketStatus(login, status, by) {
  const key = helpers.normHandle(login);
  if (!key) return null;
  const rec = { status: status === 'closed' ? 'closed' : 'open', at: Date.now(), by: by ? helpers.normHandle(by) : null };
  tickets()[key] = rec;
  db.save();
  return rec;
}

// A new message from the user reopens their ticket.
function reopenOnUserMessage(login) {
  const key = helpers.normHandle(login);
  const t = tickets()[key];
  if (t && t.status === 'closed') { t.status = 'open'; t.at = Date.now(); t.by = null; db.save(); }
}

/** One row per user who has written to support, newest first. */
function threads() {
  const doc = db.get();
  const by = new Map();
  for (const m of doc.directMessages) {
    const a = helpers.normHandle(m.sender);
    const b = helpers.normHandle(m.receiver || m.recipient);
    if (a !== SUPPORT_LOGIN && b !== SUPPORT_LOGIN) continue;
    const other = a === SUPPORT_LOGIN ? b : a;
    if (!other || other === SUPPORT_LOGIN) continue;
    const t = by.get(other) || { login: other, last: null, unread: 0, total: 0, fromUser: 0 };
    t.total += 1;
    if (a === other) t.fromUser += 1;
    if (a === other && !m.read) t.unread += 1;
    if (!t.last || Number(m.timestamp || 0) >= Number(t.last.timestamp || 0)) t.last = m;
    by.set(other, t);
  }
  // Notifications @support only sent (top-up decisions, staff alerts) are not tickets.
  return [...by.values()]
    .filter((t) => t.fromUser > 0)
    .map((t) => {
      const u = helpers.findUserByLogin(t.login);
      return {
        login: t.login,
        name: u ? (u.name || u.login) : t.login,
        unread: t.unread,
        total: t.total,
        lastText: t.last ? String(t.last.text || (t.last.image ? '📷 Фото' : '')).slice(0, 140) : '',
        lastAt: t.last ? Number(t.last.timestamp || 0) : 0,
        lastFromUser: t.last ? helpers.normHandle(t.last.sender) !== SUPPORT_LOGIN : false,
        status: ticketStatus(t.login),
      };
    })
    .sort((x, y) => (x.status === 'closed') - (y.status === 'closed') || (y.unread > 0) - (x.unread > 0) || y.lastAt - x.lastAt);
}

module.exports = { SUPPORT_LOGIN, ensureSupportUser, isSupportLogin, messagesWith, threads, ticketStatus, setTicketStatus, reopenOnUserMessage };
