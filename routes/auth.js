'use strict';

/**
 * Authentication routes: login, registration, e-mail codes, TOTP and
 * question-based 2FA, magic links, QR pairing, password changes and sessions.
 *
 * Every flow that establishes an identity returns `{ user, token }`; the token
 * is what authorises subsequent requests.
 */

const express = require('express');

const config = require('../lib/config');
const db = require('../lib/db');
const cryptoUtil = require('../lib/crypto');
const helpers = require('../lib/helpers');
const mailer = require('../lib/mailer');
const sessions = require('../lib/sessions');
const ws = require('../lib/websocket');
const safe = require('../lib/safe');
const log = require('../lib/log');
const { requireAuth } = require('../lib/middleware/auth');
const rateLimit = require('../lib/middleware/rateLimit');
const { asyncRoute, badRequest } = require('../lib/middleware/errors');

const QRCode = require('qrcode');

const router = express.Router();

// In-memory, short-lived stores.
const magicLinks = new Map(); // token -> { login, createdAt, used }
const qrSessions = new Map(); // token -> { status, createdAt, login }

const ERR_LOGIN_FORMAT = 'Логин: 4-8 символов, только латиница, цифры и подчёркивание';

function requestMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}

/** Builds the standard success envelope and mints a session token. */
const LOGIN_METHODS = {
  '/login': 'password',
  '/register': 'register',
  '/verify_2fa': 'password+totp',
  '/verify_2fa_questions': 'password+questions',
  '/verify_magic_link': 'magic_link',
};

function authSuccess(res, req, user, extra = {}) {
  const token = sessions.issue(user, requestMeta(req));
  helpers.recordLogin(user, req, extra.method || LOGIN_METHODS[req.path] || 'password');
  delete extra.method;
  return res.json({
    success: true,
    user: helpers.sanitizeSelf(user),
    token,
    ...extra,
  });
}

// Second-factor tickets: issued after a correct password, spent on success,
// 5 minutes and 5 attempts each.
const pending2fa = new Map();
const PENDING_2FA_TTL_MS = 5 * 60 * 1000;
const PENDING_2FA_ATTEMPTS = 5;

function issuePending2fa(user) {
  const now = Date.now();
  for (const [k, v] of pending2fa) if (now - v.createdAt > PENDING_2FA_TTL_MS) pending2fa.delete(k);
  const ticket = cryptoUtil.randomHex(24);
  pending2fa.set(ticket, { login: helpers.normHandle(user.login), createdAt: now, attempts: 0 });
  return ticket;
}

/** The account a valid ticket was issued for, or null. Counts the attempt. */
function claimPending2fa(req) {
  const ticket = String((req.body && req.body.pending2fa) || '');
  const item = ticket ? pending2fa.get(ticket) : null;
  if (!item) return null;
  if (Date.now() - item.createdAt > PENDING_2FA_TTL_MS || item.attempts >= PENDING_2FA_ATTEMPTS) {
    pending2fa.delete(ticket);
    return null;
  }
  item.attempts += 1;
  if (helpers.normHandle(req.body.login) && helpers.normHandle(req.body.login) !== item.login) return null;
  return { ticket, user: helpers.findUserByLogin(item.login) };
}

function purgeQrSessions() {
  const cutoff = Date.now() - config.auth.qrSessionTtlMs;
  for (const [token, s] of qrSessions) {
    if (s.createdAt < cutoff) qrSessions.delete(token);
  }
}

function purgeMagicLinks() {
  const cutoff = Date.now() - config.auth.magicLinkTtlMs;
  for (const [token, m] of magicLinks) {
    if (m.createdAt < cutoff) magicLinks.delete(token);
  }
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------
router.post('/login', rateLimit.login(), asyncRoute(async (req, res) => {
  const login = helpers.normHandle(req.body.login);
  const password = String(req.body.password || '');
  const emailCode = String(req.body.emailCode || '').trim();

  const user = helpers.findUserByLogin(login);

  // Reject malformed handles only when no such account exists, so legacy logins
  // that predate the format rule can still sign in.
  if (login && !helpers.USERNAME_RE.test(login) && !user) {
    return badRequest(res, ERR_LOGIN_FORMAT, { field: 'login' });
  }
  if (!user) {
    return badRequest(res, 'Пользователь с таким логином не найден');
  }
  if (user.isBanned) {
    return res.status(403).json({ error: 'Аккаунт заблокирован', code: 'banned' });
  }

  const check = cryptoUtil.verifyPassword(user.password, password);
  if (!check.ok) {
    log.warn(`login failed for ${login} from ${req.ip}`);
    return badRequest(res, 'Неверный пароль');
  }
  if (check.needsRehash) {
    // Upgrade a legacy plaintext record now that we know the password.
    user.password = cryptoUtil.hashPassword(password);
    db.save();
  }

  // Step 1: e-mail code, when the account has an address on file.
  const email = String(user.email || '').trim();
  if (email && config.auth.emailCodes) {
    if (!emailCode) {
      const issued = await mailer.issueCode({
        email, purpose: 'входа', keys: [login, email],
      });
      if (!issued.ok) {
        return res.status(500).json({
          error: 'Не удалось отправить код на почту. Попробуйте позже',
        });
      }
      return res.json({
        requiresEmailCode: true,
        email_masked: mailer.maskEmail(email),
        ...(issued.code ? { dev_code: issued.code } : {}),
      });
    }
    if (!mailer.checkCode(login, emailCode, email)) {
      return badRequest(res, 'Неверный код из e-mail');
    }
  }

  // Step 2: second factor. No token is issued until it succeeds. The
  // one-time `pending2fa` ticket proves the password step passed; the 2FA
  // routes refuse to sign in without it.
  const hasQuestions = Array.isArray(user.secQuestions) && user.secQuestions.length > 0;
  if (user.twoFactorEnabled || hasQuestions) {
    return res.json({
      requires2FA: true,
      pending2fa: issuePending2fa(user),
      totp: Boolean(user.twoFactorEnabled && user.twoFactorCode),
      questions: hasQuestions ? user.secQuestions.map((q) => q.q || '') : [],
      // Pre-2FA: expose only what the 2FA screen needs, not the full self
      // profile (which includes e-mail). The second factor is not passed yet.
      user: { login: user.login, name: user.name || user.login, avatarImg: user.avatarImg || null },
    });
  }

  return authSuccess(res, req, user);
}));

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------
router.post('/register', rateLimit.register(), asyncRoute(async (req, res) => {
  const doc = db.get();
  // Only these fields come from the client; everything else on the account
  // (points, gifts, Premium, numbers, NFT usernames, badges, 2FA…) is set by
  // the server. A copy of the whole body used to let a new account give itself
  // Premium, gifts and NFT usernames.
  const body = req.body || {};
  const payload = {
    login: body.login,
    password: body.password,
    email: body.email,
    code: body.code,
    name: safe.text(body.name, 50).trim() || String(body.login || ''),
    bio: safe.text(body.bio, 500),
    avatarImg: safe.mediaOrNull(body.avatarImg),
    bannerImg: safe.mediaOrNull(body.bannerImg),
  };

  const login = helpers.normHandle(payload.login);
  const email = String(payload.email || '').trim().toLowerCase();
  const code = String(payload.code || '').trim();
  const password = String(payload.password || '');

  if (!helpers.USERNAME_RE.test(login)) {
    return badRequest(res, 'Login: 4-8 chars, latin letters, digits, underscore only', { field: 'login' });
  }
  if (!password || password.length < 6) {
    return badRequest(res, 'Пароль должен содержать минимум 6 символов', { field: 'password' });
  }
  if (helpers.findUserByLogin(login)) {
    return badRequest(res, 'Login already taken');
  }
  if (helpers.isHandleTaken(login)) {
    return badRequest(res, 'Login already taken by a channel');
  }
  if (email && doc.users.some((u) => String(u.email || '').toLowerCase() === email)) {
    return badRequest(res, 'Email уже используется');
  }
  if (email && config.auth.emailCodes && !mailer.checkCode(email, code, login)) {
    return badRequest(res, 'Неверный или просроченный код из e-mail');
  }

  const user = {
    id: Date.now(),
    login,
    name: payload.name,
    bio: payload.bio,
    avatarImg: payload.avatarImg,
    bannerImg: payload.bannerImg,
    email,
    password: cryptoUtil.hashPassword(password),
    following: [],
    followers: [],
    previousLogins: [],
    aliases: [],
    nftUsernames: [],
    customBadges: [],
    receivedGifts: [],
    inventory: [],
    points: 0,
    createdAt: new Date().toISOString(),
    lastSeen: Date.now(),
  };

  doc.users.push(user);
  db.save();
  ws.invalidate('users', { login, action: 'registered' });
  log.info(`registered user ${login}`);

  return authSuccess(res, req, user);
}));

// ---------------------------------------------------------------------------
// E-mail verification codes
// ---------------------------------------------------------------------------
router.post('/send_email_code', rateLimit.email(), asyncRoute(async (req, res) => {
  const doc = db.get();
  const email = String(req.body.email || '').trim().toLowerCase();
  const login = helpers.normHandle(req.body.login);
  const password = String(req.body.password || '');

  if (!helpers.USERNAME_RE.test(login)) {
    return badRequest(res, ERR_LOGIN_FORMAT, { field: 'login' });
  }
  if (!password || password.length < 6) {
    return badRequest(res, 'Пароль должен содержать минимум 6 символов', { field: 'password' });
  }
  if (!email) {
    return badRequest(res, 'Укажите email');
  }
  if (helpers.findUserByLogin(login)) {
    return badRequest(res, 'Логин уже занят');
  }
  if (helpers.isHandleTaken(login)) {
    return badRequest(res, 'Логин уже занят каналом');
  }
  if (doc.users.some((u) => String(u.email || '').toLowerCase() === email)) {
    return badRequest(res, 'Email уже используется');
  }

  // Codes are switched off: tell the client to register straight away.
  if (!config.auth.emailCodes) return res.json({ success: true, skipCode: true });

  const issued = await mailer.issueCode({
    email, purpose: 'регистрации', keys: [email, login],
  });
  if (!issued.ok) {
    return res.status(500).json({ error: 'Не удалось отправить код на почту. Попробуйте позже' });
  }

  return res.json({ success: true, ...(issued.code ? { dev_code: issued.code } : {}) });
}));

router.post('/resend_email_code', rateLimit.email(), asyncRoute(async (req, res) => {
  if (!config.auth.emailCodes) return res.json({ success: true, skipCode: true });
  const doc = db.get();
  const login = helpers.normHandle(req.body.login);
  const email = String(req.body.email || '').trim().toLowerCase();
  const mode = req.body.mode === 'login' ? 'login' : 'register';
  const password = String(req.body.password || '');

  const cooldownKey = mode === 'login' ? login : email;
  const remaining = mailer.cooldownRemaining(cooldownKey);
  if (remaining > 0) {
    return badRequest(res, `Повторный запрос через ${remaining} сек`, { field: 'cooldown' });
  }

  if (!helpers.USERNAME_RE.test(login)) {
    return badRequest(res, ERR_LOGIN_FORMAT, { field: 'login' });
  }

  let issued;
  if (mode === 'login') {
    const user = helpers.findUserByLogin(login);
    if (!user) return badRequest(res, 'Пользователь с таким логином не найден');

    if (!cryptoUtil.verifyPassword(user.password, password).ok) {
      return badRequest(res, 'Неверный пароль');
    }
    const userEmail = String(user.email || '').trim();
    if (!userEmail) return badRequest(res, 'У пользователя не указана почта');

    issued = await mailer.issueCode({
      email: userEmail, purpose: 'входа', keys: [login, userEmail],
    });
  } else {
    if (!email) return badRequest(res, 'Укажите email');
    if (helpers.findUserByLogin(login)) return badRequest(res, 'Логин уже занят');
    if (helpers.isHandleTaken(login)) return badRequest(res, 'Логин уже занят каналом');
    if (doc.users.some((u) => String(u.email || '').toLowerCase() === email)) {
      return badRequest(res, 'Email уже используется');
    }
    issued = await mailer.issueCode({
      email, purpose: 'регистрации', keys: [email, login],
    });
  }

  if (!issued.ok) {
    return res.status(500).json({ error: 'Не удалось отправить код на почту. Попробуйте позже' });
  }
  return res.json({ success: true, ...(issued.code ? { dev_code: issued.code } : {}) });
}));

// ---------------------------------------------------------------------------
// TOTP (authenticator app)
// ---------------------------------------------------------------------------
router.post('/generate_totp_secret', requireAuth, asyncRoute(async (req, res) => {
  const secret = cryptoUtil.generateTotpSecret();
  const label = encodeURIComponent(`XNight:${req.user.login}`);
  const otpauth = `otpauth://totp/${label}?secret=${secret}&issuer=XNight&algorithm=SHA1&digits=6&period=30`;
  // Rendered on the server so the secret never goes to a third-party QR service.
  const qr = await QRCode.toString(otpauth, { type: 'svg', margin: 1, width: 220 });
  res.json({ success: true, secret, otpauth, qr });
}));

router.post('/verify_2fa', rateLimit.login(), (req, res) => {
  const login = helpers.normHandle(req.body.login);
  const code = String(req.body.pin || req.body.code || '').trim();

  const claim = claimPending2fa(req);
  if (!claim || !claim.user) return badRequest(res, 'Сначала войдите с паролем', { code: 'password_required' });
  const user = claim.user;
  if (user.isBanned) {
    return res.status(403).json({ error: 'Аккаунт заблокирован', code: 'banned' });
  }

  const secret = String(user.twoFactorCode || '').trim();
  if (!secret) return badRequest(res, 'Invalid 2FA code');

  // Historic 4-digit PIN records are still honoured.
  const isPin = secret.length === 4 && cryptoUtil.safeEqual(secret, code);
  if (!isPin && !cryptoUtil.verifyTotp(secret, code)) {
    log.warn(`2FA failed for ${login} from ${req.ip}`);
    return badRequest(res, 'Invalid 2FA code');
  }

  pending2fa.delete(claim.ticket);
  return authSuccess(res, req, user);
});

router.post('/save_2fa', requireAuth, (req, res) => {
  const user = req.user;
  const disable = Boolean(req.body.disable);
  const secret = String(req.body.secret || '').trim();
  const code = String(req.body.code || req.body.pin || '').trim();

  if (disable) {
    const current = String(user.twoFactorCode || '');
    if (user.twoFactorEnabled && current && !cryptoUtil.verifyTotp(current, code)) {
      return badRequest(res, 'Invalid 2FA code');
    }
    user.twoFactorEnabled = false;
    user.twoFactorCode = null;
  } else {
    if (!cryptoUtil.verifyTotp(secret, code)) {
      return badRequest(res, 'Invalid 2FA code');
    }
    user.twoFactorEnabled = true;
    user.twoFactorCode = secret;
  }

  db.save();
  return res.json({ success: true, user: helpers.sanitizeSelf(user) });
});

// ---------------------------------------------------------------------------
// Question-based 2FA
// ---------------------------------------------------------------------------
router.post('/setup_2fa_questions', requireAuth, (req, res) => {
  const questions = Array.isArray(req.body.questions) ? req.body.questions : [];
  if (questions.length !== 3) {
    return badRequest(res, 'Требуется ровно 3 контрольных вопроса');
  }
  for (const item of questions) {
    if (!item || !String(item.q || '').trim() || !String(item.a || '').trim()) {
      return badRequest(res, 'Каждый вопрос должен содержать текст и ответ');
    }
  }

  req.user.twoFactorEnabled = true;
  req.user.secQuestions = questions.map((q) => ({
    q: String(q.q).trim().slice(0, 200),
    a: cryptoUtil.hashAnswer(q.a),
  }));
  db.save();

  return res.json({ success: true, user: helpers.sanitizeSelf(req.user) });
});

router.post('/disable_2fa_questions', requireAuth, (req, res) => {
  req.user.twoFactorEnabled = false;
  req.user.secQuestions = [];
  db.save();
  res.json({ success: true, user: helpers.sanitizeSelf(req.user) });
});

router.post('/verify_2fa_questions', rateLimit.login(), (req, res) => {
  const login = helpers.normHandle(req.body.login);
  const answers = Array.isArray(req.body.answers) ? req.body.answers : [];

  const claim = claimPending2fa(req);
  if (!claim || !claim.user) return badRequest(res, 'Сначала войдите с паролем', { code: 'password_required' });
  const user = claim.user;
  if (user.isBanned) {
    return res.status(403).json({ error: 'Аккаунт заблокирован', code: 'banned' });
  }

  const stored = Array.isArray(user.secQuestions) ? user.secQuestions : [];
  if (stored.length < 3 || answers.length < 3) {
    return badRequest(res, 'Неверные ответы');
  }

  for (let i = 0; i < 3; i += 1) {
    if (!cryptoUtil.verifyAnswer(stored[i].a, answers[i])) {
      log.warn(`2FA questions failed for ${login} from ${req.ip}`);
      return badRequest(res, 'Неверные ответы на контрольные вопросы');
    }
  }

  // Upgrade answers stored as plain text to hashes.
  if (stored.some((q) => !cryptoUtil.isAnswerHash(q.a))) {
    user.secQuestions = stored.map((q, i) => ({ q: q.q, a: cryptoUtil.hashAnswer(answers[i]) }));
    db.save();
  }

  pending2fa.delete(claim.ticket);
  return authSuccess(res, req, user);
});

// ---------------------------------------------------------------------------
// Magic links
// ---------------------------------------------------------------------------
router.post('/generate_magic_link', requireAuth, (req, res) => {
  purgeMagicLinks();

  // A user may only mint a link for their own account; admins for anyone.
  const requested = helpers.normHandle(req.body.login) || helpers.normHandle(req.user.login);
  const target = requested === helpers.normHandle(req.user.login) || req.user.isAdmin
    ? helpers.findUserByLogin(requested)
    : null;

  if (!target) {
    return res.status(403).json({ error: 'Недостаточно прав', code: 'forbidden' });
  }

  const token = cryptoUtil.randomHex(16);
  magicLinks.set(token, {
    login: helpers.normHandle(target.login),
    createdAt: Date.now(),
    used: false,
  });

  return res.json({
    success: true,
    token,
    link: `${config.publicUrl}/app?magic_token=${token}`,
  });
});

router.post('/verify_magic_link', rateLimit.login(), (req, res) => {
  purgeMagicLinks();

  const token = String(req.body.token || '').trim();
  const item = magicLinks.get(token);

  if (!item || item.used || Date.now() - item.createdAt > config.auth.magicLinkTtlMs) {
    return badRequest(res, 'Одноразовая ссылка недействительна или её срок истёк');
  }

  const user = helpers.findUserByLogin(item.login);
  if (!user) return badRequest(res, 'Пользователь не найден');
  if (user.isBanned) {
    return res.status(403).json({ error: 'Аккаунт заблокирован', code: 'banned' });
  }

  item.used = true;
  magicLinks.delete(token);

  return authSuccess(res, req, user);
});

// ---------------------------------------------------------------------------
// QR pairing
// ---------------------------------------------------------------------------
router.post('/qr/generate', rateLimit.login(), (req, res) => {
  purgeQrSessions();
  const token = cryptoUtil.randomHex(16);
  // The device asking to sign in, shown on the phone before it approves.
  qrSessions.set(token, {
    status: 'pending',
    createdAt: Date.now(),
    login: null,
    ua: String(req.get('user-agent') || '').slice(0, 300),
    ip: String(req.ip || ''),
  });
  res.json({ success: true, token, url: qrLoginUrl(token), ttlMs: config.auth.qrSessionTtlMs });
});

function qrLoginUrl(token) {
  return `${config.publicUrl}/app#qr-login/${token}`;
}

/** The QR picture for a pending sign-in token (SVG, rendered on this server). */
router.get('/qr/image', asyncRoute(async (req, res) => {
  purgeQrSessions();
  const token = String(req.query.token || '').trim();
  const session = qrSessions.get(token);
  if (!session || session.status !== 'pending') return res.status(404).end();
  const svg = await QRCode.toString(qrLoginUrl(token), { type: 'svg', margin: 1, width: 240 });
  res.set('Cache-Control', 'no-store').type('image/svg+xml').send(svg);
}));

/** What the phone shows before approving: which device wants to sign in. */
router.post('/qr/describe', requireAuth, (req, res) => {
  purgeQrSessions();
  const token = String(req.body.token || '').trim();
  const session = qrSessions.get(token);
  if (!session || session.status !== 'pending') {
    return badRequest(res, 'QR-код устарел. Обновите его на устройстве, где входите.');
  }
  return res.json({ success: true, userAgent: session.ua, ip: session.ip, createdAt: session.createdAt });
});

router.post('/qr/status', (req, res) => {
  purgeQrSessions();

  const token = String(req.body.token || '').trim();
  const session = qrSessions.get(token);
  if (!session) return badRequest(res, 'Invalid token');

  if (session.status !== 'authorized') {
    return res.json({ status: 'pending' });
  }

  const user = helpers.findUserByLogin(session.login);
  if (!user) return res.json({ status: 'pending' });

  // One-shot: the pairing token cannot be replayed.
  qrSessions.delete(token);

  // The second factor still applies to a QR sign-in: hand out the same
  // one-time ticket as a password login, so the new device can enter the code.
  const hasQuestions = Array.isArray(user.secQuestions) && user.secQuestions.length > 0;
  if (user.twoFactorEnabled || hasQuestions) {
    return res.json({
      status: 'authorized',
      requires2FA: true,
      pending2fa: issuePending2fa(user),
      totp: Boolean(user.twoFactorEnabled && user.twoFactorCode),
      questions: hasQuestions ? user.secQuestions.map((q) => q.q || '') : [],
      // Pre-2FA: expose only what the 2FA screen needs, not the full self
      // profile (which includes e-mail). The second factor is not passed yet.
      user: { login: user.login, name: user.name || user.login, avatarImg: user.avatarImg || null },
    });
  }

  const authToken = sessions.issue(user, requestMeta(req));
  helpers.recordLogin(user, req, 'qr');
  return res.json({
    status: 'authorized',
    requires2FA: false,
    user: helpers.sanitizeSelf(user),
    token: authToken,
  });
});

// Confirming a QR code requires an authenticated device — this is what makes
// the flow safe: only a logged-in phone can approve a desktop login.
router.post('/qr/authorize', requireAuth, (req, res) => {
  purgeQrSessions();

  const token = String(req.body.token || '').trim();
  const session = qrSessions.get(token);
  if (!session || session.status !== 'pending') {
    return badRequest(res, 'Invalid or expired token');
  }

  session.status = 'authorized';
  session.login = helpers.normHandle(req.user.login);
  return res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Passwords, sessions, identity
// ---------------------------------------------------------------------------
router.post('/change_password', requireAuth, rateLimit.login(), (req, res) => {
  const user = req.user;
  const current = String(req.body.currentPassword || '');
  const next = String(req.body.newPassword || '');

  if (!cryptoUtil.verifyPassword(user.password, current).ok) {
    return badRequest(res, 'Текущий пароль указан неверно');
  }
  if (!helpers.PASSWORD_STRONG.test(next)) {
    return badRequest(
      res,
      'Новый пароль: мин 8 символов, заглавная, строчная буква, цифра и спецсимвол',
    );
  }

  user.password = cryptoUtil.hashPassword(next);

  // Invalidate every other session, then re-issue one for this device. This
  // also moves the account's session epoch on, so a token that survives
  // somewhere outside the session list is refused as well.
  sessions.revokeAllForUser(user);
  const token = sessions.issue(user, requestMeta(req));
  db.save();
  log.info(`password changed for ${helpers.normHandle(user.login)}`);

  return res.json({ success: true, message: 'Пароль успешно изменён', token });
});

/** Returns the caller's own record — lets the client validate a stored token. */
router.get('/me', (req, res) => {
  if (!req.user) {
    return res.status(401).json({
      error: 'Требуется вход в аккаунт',
      code: 'unauthorized',
      expired: Boolean(req.sessionToken),
    });
  }
  return res.json({ success: true, user: helpers.sanitizeSelf(req.user) });
});

router.post('/logout', (req, res) => {
  if (req.sessionToken) sessions.revoke(req.sessionToken);
  res.json({ success: true });
});

router.get('/sessions', requireAuth, (req, res) => {
  res.json({ sessions: sessions.listForUser(req.user, req.sessionToken) });
});

router.post('/sessions/revoke', requireAuth, (req, res) => {
  const id = String(req.body.id || '').trim();
  if (!id) return badRequest(res, 'Укажите сессию');

  const removed = sessions.revokeById(req.user, id);
  res.json({ success: true, removed });
});

router.post('/sessions/revoke_others', requireAuth, (req, res) => {
  sessions.revokeAllForUser(req.user);
  const token = sessions.issue(req.user, requestMeta(req));
  res.json({ success: true, token });
});

router.post('/check_username', (req, res) => {
  const b = req.body;
  const username = helpers.normHandle(b.username || b.login || b.handle || b.slug);
  const ignoreUserLogin = helpers.normHandle(b.currentLogin)
    || (req.user ? helpers.normHandle(req.user.login) : '');

  if (!username) {
    return res.json({ valid: false, available: false, reason: 'Укажите юзернейм' });
  }
  if (username.length < 4 || username.length > 8) {
    return res.json({
      valid: false,
      available: false,
      reason: 'Минимум 4 буквы (4-8 символов, латиница/цифры/_)',
    });
  }
  if (!helpers.USERNAME_RE.test(username)) {
    return res.json({
      valid: false, available: false, reason: 'Только латинские буквы, цифры и _',
    });
  }

  const taken = helpers.isHandleTaken(username, {
    ignoreUserLogin,
    ignorePublicId: b.currentPublicId,
  });

  return res.json({
    valid: true,
    available: !taken,
    reason: taken ? 'Юзернейм уже занят' : 'Юзернейм свободен',
  });
});

module.exports = router;
module.exports._magicLinks = magicLinks;
module.exports._qrSessions = qrSessions;
