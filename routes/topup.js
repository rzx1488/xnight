'use strict';

/**
 * Balance top-up by request. The user creates a request for N nights and pays
 * by the instructions (TOPUP_INSTRUCTIONS), quoting the request code; an admin
 * credits it in Admin → «Пополнения». The user is told by a message from
 * @support.
 */
const express = require('express');
const crypto = require('crypto');

const config = require('../lib/config');
const db = require('../lib/db');
const helpers = require('../lib/helpers');
const ws = require('../lib/websocket');
const support = require('../lib/support');
const roles = require('../lib/roles');
const { requireAuth, requireAdmin } = require('../lib/middleware/auth');
const rateLimit = require('../lib/middleware/rateLimit');
const { badRequest, notFound } = require('../lib/middleware/errors');

const router = express.Router();
const MAX_PENDING = 3;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function topups() {
  const doc = db.get();
  if (!Array.isArray(doc.topups)) doc.topups = [];
  return doc.topups;
}

function newCode() {
  const bytes = crypto.randomBytes(6);
  let s = '';
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `XN-${s}`;
}

const priceRub = (nights) => Math.ceil(nights / config.topup.rate);
const methodOf = (id) => config.topup.methods.find((m) => m.id === id) || null;
const methodTitle = (id) => (methodOf(id) || { title: '—' }).title;

function view(t) {
  return {
    id: t.id, code: t.code, login: t.login, nights: t.nights, priceRub: t.priceRub,
    method: t.method || 'transfer', methodTitle: methodTitle(t.method || 'transfer'),
    status: t.status, createdAt: t.createdAt, decidedAt: t.decidedAt || null, note: t.note || '',
  };
}

/** Sends a message from @support (decisions to users, new requests to staff). */
function notifyUser(login, text) {
  const doc = db.get();
  if (!helpers.findUserByLogin(support.SUPPORT_LOGIN)) return;
  const message = {
    id: `m_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    sender: support.SUPPORT_LOGIN,
    receiver: helpers.normHandle(login),
    text,
    image: null,
    timestamp: Date.now(),
    createdAt: new Date().toISOString(),
    read: false,
  };
  doc.directMessages.push(message);
  ws.deliverDirectMessage(message);
  ws.invalidate('directMessages', { participants: [support.SUPPORT_LOGIN, message.receiver], action: 'created' }, {
    logins: [support.SUPPORT_LOGIN, message.receiver],
  });
}

// ---------------------------------------------------------------------------
// User
// ---------------------------------------------------------------------------
router.get('/topup', requireAuth, (req, res) => {
  const me = helpers.normHandle(req.user.login);
  res.json({
    success: true,
    rate: config.topup.rate,
    min: config.topup.min,
    max: config.topup.max,
    instructions: config.topup.instructions,
    telegram: config.topup.telegram,
    methods: config.topup.methods,
    balance: helpers.toInt(req.user.points, 0),
    requests: topups().filter((t) => t.login === me).slice(-20).reverse().map(view),
  });
});

router.post('/topup/request', requireAuth, rateLimit.limit('topup', { windowMs: 60 * 60 * 1000, max: 10 }), (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const nights = Number(req.body && req.body.nights);
  if (!Number.isSafeInteger(nights) || nights < config.topup.min || nights > config.topup.max) {
    return badRequest(res, `Сумма: от ${config.topup.min} до ${config.topup.max} nights`);
  }
  const method = methodOf(String(req.body && req.body.method || 'transfer'));
  if (!method) return badRequest(res, 'Выберите способ оплаты');
  if (method.soon) return badRequest(res, `${method.title} пока в разработке — выберите другой способ`);
  const pending = topups().filter((t) => t.login === me && t.status === 'pending');
  if (pending.length >= MAX_PENDING) {
    return badRequest(res, `У вас уже ${pending.length} неоплаченные заявки. Дождитесь их проверки или отмените.`);
  }
  let code = newCode();
  while (topups().some((t) => t.code === code)) code = newCode();
  const t = {
    id: `tp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    code,
    login: me,
    nights,
    priceRub: priceRub(nights),
    method: method.id,
    status: 'pending',
    createdAt: Date.now(),
  };
  topups().push(t);
  // Requests go to leads and owners.
  const text = `💳 Новая заявка ${t.code}: @${me}, ${t.nights.toLocaleString('ru-RU')} nights, ${t.priceRub.toLocaleString('ru-RU')} ₽, ${method.title}. Админка → «Пополнения».`;
  for (const u of db.get().users) {
    if (roles.can(u, 'topups') && helpers.normHandle(u.login) !== me) notifyUser(u.login, text);
  }
  db.save();
  return res.json({ success: true, request: view(t), instructions: method.instructions, telegram: config.topup.telegram });
});

router.post('/topup/cancel', requireAuth, (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const t = topups().find((x) => x.id === String(req.body && req.body.id || '') && x.login === me);
  if (!t) return notFound(res, 'Заявка не найдена');
  if (t.status !== 'pending') return badRequest(res, 'Эту заявку уже проверили');
  t.status = 'cancelled';
  t.decidedAt = Date.now();
  db.save();
  return res.json({ success: true, request: view(t) });
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
const admin = express.Router();
admin.use(requireAdmin);

admin.get('/', (req, res) => {
  const status = String(req.query.status || '');
  const list = topups().filter((t) => !status || t.status === status).slice(-300).reverse();
  res.json({
    success: true,
    pending: topups().filter((t) => t.status === 'pending').length,
    requests: list.map((t) => {
      const u = helpers.findUserByLogin(t.login);
      return { ...view(t), name: u ? (u.name || u.login) : t.login, decidedBy: t.decidedBy || '' };
    }),
  });
});

admin.post('/approve', (req, res) => {
  const t = topups().find((x) => x.id === String(req.body && req.body.id || ''));
  if (!t) return notFound(res, 'Заявка не найдена');
  if (t.status !== 'pending') return badRequest(res, 'Заявка уже обработана');
  const user = helpers.findUserByLogin(t.login);
  if (!user) return notFound(res, 'Пользователь не найден');

  user.points = helpers.toInt(user.points, 0) + t.nights;
  t.status = 'paid';
  t.decidedAt = Date.now();
  t.decidedBy = helpers.normHandle(req.user.login);
  helpers.addAuditLog(req.user.login, 'topup_approve', t.login, `${t.code} +${t.nights}`);
  notifyUser(t.login, `✅ Пополнение ${t.code} зачислено: +${t.nights.toLocaleString('ru-RU')} nights. Спасибо!`);
  db.save();
  ws.invalidate('users', { login: t.login, action: 'topup' });
  return res.json({ success: true, request: view(t), balance: user.points });
});

admin.post('/reject', (req, res) => {
  const t = topups().find((x) => x.id === String(req.body && req.body.id || ''));
  if (!t) return notFound(res, 'Заявка не найдена');
  if (t.status !== 'pending') return badRequest(res, 'Заявка уже обработана');
  t.status = 'rejected';
  t.note = String(req.body && req.body.note || '').trim().slice(0, 300);
  t.decidedAt = Date.now();
  t.decidedBy = helpers.normHandle(req.user.login);
  helpers.addAuditLog(req.user.login, 'topup_reject', t.login, `${t.code} ${t.note}`);
  notifyUser(t.login, `❌ Заявка ${t.code} на ${t.nights.toLocaleString('ru-RU')} nights отклонена.${t.note ? ' Причина: ' + t.note : ''} Если вы оплатили — ответьте на это сообщение.`);
  db.save();
  return res.json({ success: true, request: view(t) });
});

router.use('/admin/topups', admin);

module.exports = router;
