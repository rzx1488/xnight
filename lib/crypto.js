'use strict';

/**
 * Password hashing, TOTP and session tokens.
 *
 * The PBKDF2 parameters and the base32/HMAC-SHA1 TOTP construction are
 * byte-compatible with the original Python implementation, so existing
 * passwords and paired authenticator apps keep working.
 */

const crypto = require('crypto');
const config = require('./config');

const B32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------
// New records: `pbkdf2$<iterations>$<salt hex>$<hash hex>` with a random salt
// per account. Older records are a bare hex hash made with the site-wide salt
// (still accepted, upgraded on the next sign-in) or, very old, plain text.
const HASH_PREFIX = 'pbkdf2$';

function pbkdf2(password, salt, iterations) {
  return crypto.pbkdf2Sync(String(password), salt, iterations, 32, 'sha256').toString('hex');
}

function hashPassword(password) {
  if (!password) return '';
  const iterations = Math.max(config.auth.pbkdf2Iterations, 210000);
  const salt = crypto.randomBytes(16).toString('hex');
  return `${HASH_PREFIX}${iterations}$${salt}$${pbkdf2(password, Buffer.from(salt, 'hex'), iterations)}`;
}

/** The old site-wide-salt hash, only for checking legacy records. */
function legacyHash(password) {
  return pbkdf2(password, Buffer.from(config.auth.passwordSalt), config.auth.pbkdf2Iterations);
}

/** Constant-time comparison that tolerates differing lengths. */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a == null ? '' : a), 'utf-8');
  const bufB = Buffer.from(String(b == null ? '' : b), 'utf-8');
  if (bufA.length !== bufB.length) {
    // Still perform a comparison so the timing does not leak the length.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

const LEGACY_HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Verifies a supplied password against the stored value. Returns
 * `{ ok, needsRehash }`; callers re-hash legacy records after a success.
 * A stored hash is never accepted as the password itself.
 */
function verifyPassword(stored, supplied) {
  const storedStr = String(stored == null ? '' : stored);
  const suppliedStr = String(supplied == null ? '' : supplied);
  if (!storedStr || !suppliedStr) return { ok: false, needsRehash: false };

  if (storedStr.startsWith(HASH_PREFIX)) {
    const [, iter, salt, hash] = storedStr.split('$');
    const iterations = parseInt(iter, 10);
    if (!iterations || !salt || !hash) return { ok: false, needsRehash: false };
    const ok = safeEqual(hash, pbkdf2(suppliedStr, Buffer.from(salt, 'hex'), iterations));
    return { ok, needsRehash: ok && iterations < Math.max(config.auth.pbkdf2Iterations, 210000) };
  }
  if (LEGACY_HASH_RE.test(storedStr)) {
    const ok = safeEqual(storedStr, legacyHash(suppliedStr));
    return { ok, needsRehash: ok };
  }
  // Very old plain-text record.
  const ok = safeEqual(storedStr, suppliedStr);
  return { ok, needsRehash: ok };
}

// Security-question answers: case- and space-insensitive, stored as hashes.
function normAnswer(answer) {
  return String(answer == null ? '' : answer).trim().toLowerCase().replace(/\s+/g, ' ');
}

function hashAnswer(answer) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${HASH_PREFIX}100000$${salt}$${pbkdf2(normAnswer(answer), Buffer.from(salt, 'hex'), 100000)}`;
}

function isAnswerHash(stored) {
  return String(stored || '').startsWith(HASH_PREFIX);
}

function verifyAnswer(stored, answer) {
  const s = String(stored == null ? '' : stored);
  if (!normAnswer(answer)) return false;
  if (isAnswerHash(s)) {
    const [, iter, salt, hash] = s.split('$');
    return safeEqual(hash, pbkdf2(normAnswer(answer), Buffer.from(salt, 'hex'), parseInt(iter, 10) || 100000));
  }
  return safeEqual(normAnswer(s), normAnswer(answer));
}

// ---------------------------------------------------------------------------
// Base32 / TOTP
// ---------------------------------------------------------------------------
function base32Decode(secret) {
  const clean = String(secret || '').replace(/\s+/g, '').toUpperCase().replace(/=+$/, '');
  if (!clean) return null;

  let bits = '';
  for (const ch of clean) {
    const val = B32_ALPHABET.indexOf(ch);
    if (val === -1) return null;
    bits += val.toString(2).padStart(5, '0');
  }

  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return bytes.length ? Buffer.from(bytes) : null;
}

function base32Encode(buf) {
  let bits = '';
  for (const byte of buf) bits += byte.toString(2).padStart(8, '0');

  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    out += B32_ALPHABET[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  }
  return out;
}

function totpAt(secret, interval) {
  const key = base32Decode(secret);
  if (!key) return '';

  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(interval));

  const digest = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = digest[19] & 0x0f;
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1000000;
  return String(code).padStart(6, '0');
}

function currentInterval(now = Date.now()) {
  return Math.floor(now / 1000 / 30);
}

function getTotpToken(secret) {
  return totpAt(secret, currentInterval());
}

/** Accepts codes from the ±2 step window, as the Python version did. */
function verifyTotp(secret, code) {
  const supplied = String(code == null ? '' : code).trim();
  if (!/^\d{6}$/.test(supplied)) return false;

  const base = currentInterval();
  for (const offset of [-2, -1, 0, 1, 2]) {
    if (safeEqual(totpAt(secret, base + offset), supplied)) return true;
  }
  return false;
}

function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(10));
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------
function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Sessions are stored as SHA-256 digests so a DB leak cannot be replayed. */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomNumericCode(digits = 6) {
  const max = 10 ** digits;
  const min = 10 ** (digits - 1);
  return String(min + crypto.randomInt(max - min));
}

module.exports = {
  hashPassword,
  verifyPassword,
  hashAnswer,
  verifyAnswer,
  isAnswerHash,
  safeEqual,
  base32Decode,
  base32Encode,
  totpAt,
  currentInterval,
  getTotpToken,
  verifyTotp,
  generateTotpSecret,
  randomToken,
  hashToken,
  randomHex,
  randomNumericCode,
};
