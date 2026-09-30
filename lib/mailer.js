'use strict';

/**
 * Outgoing mail + verification codes.
 *
 * Codes live in memory with an explicit TTL. Credentials come from the
 * environment (see .env.example); if SMTP is not configured the transport is
 * disabled rather than crashing at boot.
 */

const nodemailer = require('nodemailer');

const config = require('./config');
const cryptoUtil = require('./crypto');
const log = require('./log');

// key -> { code, issuedAt }
const codes = new Map();

let transport = null;
let transportBroken = false;

function getTransport() {
  if (transport || transportBroken) return transport;

  if (!config.smtp.enabled) {
    transportBroken = true;
    log.warn('mail: SMTP disabled (SMTP_ENABLED=false)');
    return null;
  }
  if (!config.smtp.user || !config.smtp.pass) {
    transportBroken = true;
    log.warn('mail: SMTP credentials missing — verification e-mails are disabled. '
      + 'Set SMTP_USER and SMTP_PASS in .env');
    return null;
  }

  try {
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
      connectionTimeout: 20000,
      greetingTimeout: 20000,
      socketTimeout: 30000,
    });
    return transport;
  } catch (e) {
    transportBroken = true;
    log.error(`mail: transport init failed: ${e.message}`);
    return null;
  }
}

function isConfigured() {
  return Boolean(config.smtp.enabled && config.smtp.user && config.smtp.pass);
}

function normKey(key) {
  return String(key || '').trim().toLowerCase();
}

function purgeExpired() {
  const cutoff = Date.now() - config.auth.emailCodeTtlMs;
  for (const [key, entry] of codes) {
    if (entry.issuedAt < cutoff) codes.delete(key);
  }
}

/** Stores one code under up to two lookup keys (e.g. login and e-mail). */
function setCode(key1, code, key2) {
  purgeExpired();
  const entry = { code: String(code).trim(), issuedAt: Date.now() };
  if (key1) codes.set(normKey(key1), entry);
  if (key2) codes.set(normKey(key2), entry);
}

/** Consumes a code. Returns true on a match; both keys are then invalidated. */
function checkCode(key1, supplied, key2) {
  purgeExpired();
  const provided = String(supplied || '').trim();
  if (!provided) return false;

  for (const key of [key1, key2]) {
    if (!key) continue;
    const entry = codes.get(normKey(key));
    if (entry && cryptoUtil.safeEqual(entry.code, provided)) {
      if (key1) codes.delete(normKey(key1));
      if (key2) codes.delete(normKey(key2));
      return true;
    }
  }
  return false;
}

/** Seconds left before a new code may be requested for `key`. */
function cooldownRemaining(key) {
  const entry = codes.get(normKey(key));
  if (!entry) return 0;
  const elapsed = Date.now() - entry.issuedAt;
  const remaining = Math.ceil((config.auth.emailResendCooldownMs - elapsed) / 1000);
  return remaining > 0 ? remaining : 0;
}

function renderCodeEmail(code, purpose) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; background: #0c0c0e; border-radius: 20px; overflow: hidden; color: #eff3f4; border: 1px solid #161616;">
        <div style="background: linear-gradient(135deg, #1d9bf0, #0044ff); padding: 30px; text-align: center;">
            <h1 style="margin: 0; color: #ffffff; font-size: 28px; font-weight: 800; letter-spacing: 2px;">XNIGHT SECURITY</h1>
        </div>
        <div style="padding: 40px 30px; background: #121216;">
            <p style="font-size: 16px; color: #aaaaaa; margin-top: 0;">Здравствуйте!</p>
            <p style="font-size: 15px; line-height: 1.6; color: #dddddd;">Был запрошен проверочный код для <b>${purpose}</b> в вашу учетную запись XNight. Никому не сообщайте этот код.</p>
            <div style="margin: 35px 0; text-align: center;">
                <span style="display: inline-block; padding: 18px 40px; font-size: 38px; font-weight: bold; background: #181826; border-radius: 16px; letter-spacing: 8px; color: #1d9bf0; border: 1px solid #2a2a35; box-shadow: 0 10px 30px rgba(0,0,0,0.3);">${code}</span>
            </div>
            <p style="font-size: 13px; color: #666666; text-align: center;">Если это были не вы, срочно измените пароль или включите 2FA.</p>
        </div>
    </div>`;
}

/** Sends a verification code. Resolves to true when the message was accepted. */
async function sendCode(toEmail, code, purpose = 'входа') {
  const tx = getTransport();
  if (!tx) return false;

  try {
    await tx.sendMail({
      from: config.smtp.from,
      to: toEmail,
      subject: `Код для ${purpose}`,
      html: renderCodeEmail(code, purpose),
    });
    return true;
  } catch (e) {
    log.error(`mail: send failed to ${toEmail}: ${e.name}: ${e.message}`);
    return false;
  }
}

/**
 * Issues, stores and delivers a code in one step.
 *
 * Returns `{ ok, code, delivered }`. When SMTP is unconfigured and
 * EXPOSE_EMAIL_CODES is on, `code` is returned so a dev environment stays
 * usable; otherwise `code` is omitted.
 */
async function issueCode({ email, purpose, keys }) {
  const code = cryptoUtil.randomNumericCode(6);
  const [key1, key2] = keys;
  setCode(key1, code, key2);

  const delivered = await sendCode(email, code, purpose);
  const expose = config.smtp.exposeCodesInResponse;

  if (!delivered && !expose) {
    return { ok: false, delivered: false };
  }
  return { ok: true, delivered, code: expose ? code : undefined };
}

/** Masks an address for display: `al***@example.com`. */
function maskEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2 || !parts[0]) return 'e***@mail.com';
  return `${parts[0].slice(0, 2)}***@${parts[1]}`;
}

module.exports = {
  isConfigured,
  setCode,
  checkCode,
  cooldownRemaining,
  sendCode,
  issueCode,
  maskEmail,
  _codes: codes,
};
