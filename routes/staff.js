'use strict';

/**
 * Staff tools that do not need full admin rights, mounted on /api/admin ahead
 * of routes/admin.js (which is «руководитель»+ only):
 *   support inbox (moderator+), reports and post deletion (moderator+),
 *   roles (admin+ hand out moderators, leads admins, owners leads).
 */
const express = require('express');

const db = require('../lib/db');
const helpers = require('../lib/helpers');
const ws = require('../lib/websocket');
const roles = require('../lib/roles');
const support = require('../lib/support');
const sessions = require('../lib/sessions');
const { requireAuth } = require('../lib/middleware/auth');
const { badRequest, notFound } = require('../lib/middleware/errors');

const router = express.Router();

function perm(name) {
  return (req, res, next) => requireAuth(req, res, () => {
    if (!roles.can(req.user, name)) return res.status(403).json({ error: 'Недостаточно прав', code: 'forbidden' });
    return next();
  });
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------
/** Who I am on staff and what I may do (drives the admin panel). */
router.get('/me', requireAuth, (req, res) => {
  const u = req.user;
  res.json({
    success: true,
    role: u.role || '',
    roleName: roles.ROLE_NAMES[u.role] || '',
    rank: roles.rankOf(u),
    can: Object.fromEntries(Object.keys(roles.PERMS).map((p) => [p, roles.can(u, p)])),
    assignable: roles.assignable(u),
  });
});

router.get('/staff_users', perm('roles.moderator'), (req, res) => {
  const doc = db.get();
  res.json({
    success: true,
    assignable: roles.assignable(req.user),
    users: doc.users
      .filter((u) => !u.isSupport)
      .map((u) => ({
        id: u.id,
        login: u.login,
        name: u.name || u.login,
        role: u.role || '',
        avatarImg: u.avatarImg || null,
      })),
  });
});

router.post('/set_role', perm('roles.moderator'), (req, res) => {
  const target = helpers.findUserByLogin(helpers.normHandle(req.body.login));
  const role = String(req.body.role || '');
  const reason = roles.checkSetRole(req.user, target, role);
  if (reason) return res.status(target ? 403 : 404).json({ error: reason });
  const before = target.role || '';
  roles.setRole(target, role);
  // Rights carried by old tokens must not outlive a demotion.
  if (roles.RANK[before] > (roles.RANK[role] || 0)) sessions.revokeAllForUser(target);
  db.save();
  helpers.addAuditLog(req.user.login, 'set_role', target.login, `${before || '—'} -> ${role || '—'}`);
  ws.invalidate('users', { login: helpers.normHandle(target.login), action: 'role' });
  return res.json({ success: true, login: target.login, role: target.role || '' });
});

// ---------------------------------------------------------------------------
// Support inbox: conversations with @support, answered by site admins
// ---------------------------------------------------------------------------
router.get('/support/threads', perm('support'), (req, res) => {
  res.json({ success: true, threads: support.threads() });
});

router.get('/support/thread', perm('support'), (req, res) => {
  const login = helpers.normHandle(req.query.login);
  const user = helpers.findUserByLogin(login);
  if (!user) return res.status(404).json({ error: 'Пользователь не найден' });
  const messages = support.messagesWith(login);
  // Opening the thread marks the user's messages as read by support.
  let changed = false;
  for (const m of messages) {
    if (helpers.normHandle(m.sender) === login && !m.read) { m.read = true; changed = true; }
  }
  if (changed) {
    db.save();
    ws.deliverMessagesRead(login, support.SUPPORT_LOGIN);
  }
  return res.json({
    success: true,
    user: { login: user.login, name: user.name || user.login, email: user.email || '', id: user.id },
    status: support.ticketStatus(login),
    messages: messages.map((m) => ({
      id: m.id, sender: m.sender, text: m.text || '', image: m.image || null, timestamp: m.timestamp, read: !!m.read,
    })),
  });
});

router.post('/support/reply', perm('support'), (req, res) => {
  const doc = db.get();
  const login = helpers.normHandle(req.body.login);
  const user = helpers.findUserByLogin(login);
  if (!user || support.isSupportLogin(login)) return res.status(404).json({ error: 'Пользователь не найден' });
  const text = String(req.body.text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 4000);
  if (!text) return res.status(400).json({ error: 'Пустой ответ' });
  const message = {
    id: `m_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`,
    sender: support.SUPPORT_LOGIN,
    receiver: login,
    text,
    image: null,
    timestamp: Date.now(),
    createdAt: new Date().toISOString(),
    read: false,
    supportAgent: helpers.normHandle(req.user.login),
  };
  doc.directMessages.push(message);
  db.save();
  ws.deliverDirectMessage(message);
  ws.invalidate('directMessages', { participants: [support.SUPPORT_LOGIN, login], action: 'created' }, {
    logins: [support.SUPPORT_LOGIN, login],
  });
  helpers.addAuditLog(req.user.login, 'support_reply', login, text.slice(0, 80));
  return res.json({ success: true, message: { id: message.id, sender: message.sender, text, timestamp: message.timestamp, read: false } });
});


// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------
router.post('/support/close', perm('support'), (req, res) => {
  const login = helpers.normHandle(req.body.login);
  const user = helpers.findUserByLogin(login);
  if (!user || support.isSupportLogin(login)) return res.status(404).json({ error: 'Пользователь не найден' });
  support.setTicketStatus(login, 'closed', req.user.login);
  // Tell the user their request was closed.
  const message = {
    id: `m_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`,
    sender: support.SUPPORT_LOGIN,
    receiver: login,
    text: 'Обращение закрыто. Если вопрос остался — просто напишите сюда ещё раз, и оно откроется снова.',
    image: null,
    timestamp: Date.now(),
    createdAt: new Date().toISOString(),
    read: false,
    supportAgent: helpers.normHandle(req.user.login),
    system: true,
  };
  db.get().directMessages.push(message);
  db.save();
  ws.deliverDirectMessage(message);
  ws.invalidate('directMessages', { participants: [support.SUPPORT_LOGIN, login], action: 'created' }, { logins: [support.SUPPORT_LOGIN, login] });
  helpers.addAuditLog(req.user.login, 'support_close', login, '');
  return res.json({ success: true, status: 'closed' });
});

router.post('/support/reopen', perm('support'), (req, res) => {
  const login = helpers.normHandle(req.body.login);
  const user = helpers.findUserByLogin(login);
  if (!user || support.isSupportLogin(login)) return res.status(404).json({ error: 'Пользователь не найден' });
  support.setTicketStatus(login, 'open', req.user.login);
  helpers.addAuditLog(req.user.login, 'support_reopen', login, '');
  ws.invalidate('directMessages', { participants: [support.SUPPORT_LOGIN, login], action: 'updated' }, { logins: [support.SUPPORT_LOGIN, login] });
  return res.json({ success: true, status: 'open' });
});

router.post('/delete_post', perm('posts'), (req, res) => {
  const doc = db.get();
  const postId = String(req.body.postId || '');
  const before = doc.posts.length;

  doc.posts = doc.posts.filter((p) => String(p.id) !== postId);
  if (doc.posts.length === before) return notFound(res, 'Пост не найден');

  db.save();
  helpers.addAuditLog(req.user.login, 'delete_post', postId);
  ws.invalidate('posts', { postId, action: 'deleted' });
  return res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
router.post('/reports', perm('reports'), (req, res) => {
  res.json({ reports: db.get().reports });
});

router.get('/reports', perm('reports'), (req, res) => {
  res.json({ reports: db.get().reports });
});

router.post('/report_action', perm('reports'), (req, res) => {
  const doc = db.get();
  const reportId = req.body.reportId;
  const action = String(req.body.action || '');

  const report = doc.reports.find((r) => String(r.id) === String(reportId));
  if (!report) return notFound(res, 'Жалоба не найдена');

  report.status = 'resolved';
  report.actionTaken = action;
  report.resolvedBy = helpers.normHandle(req.user.login);
  report.resolvedAt = new Date().toISOString();

  helpers.addAuditLog(
    req.user.login,
    `report_action:${action}`,
    `${report.targetType}:${report.targetId}`,
    report.reason,
  );

  if (action === 'delete_content' && report.targetType === 'post') {
    doc.posts = doc.posts.filter((p) => String(p.id) !== String(report.targetId));
  }

  db.save();
  if (action === 'delete_content' && report.targetType === 'post') {
    ws.invalidate('posts', { postId: String(report.targetId), action: 'deleted' });
  }
  return res.json({ success: true, reports: doc.reports });
});


module.exports = router;
