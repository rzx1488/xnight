'use strict';

/**
 * Creates (or resets) a personal owner account.
 *
 * Run with the server stopped, so the in-memory document cannot overwrite the
 * change on its next flush.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DB = process.env.DB_FILE || path.join(ROOT, 'database.json');
const BAK = `${DB}.bak`;

const crypt = require(path.join(ROOT, 'lib', 'crypto.js'));

const LOGIN = process.argv[2] || 'root';
const PASSWORD = process.argv[3];

if (!PASSWORD) {
  console.error('usage: node scripts/create-account.js <login> <password>');
  process.exit(1);
}

const handle = String(LOGIN).trim().toLowerCase().replace(/@/g, '');

if (!/^[A-Za-z0-9_]{4,8}$/.test(handle)) {
  console.error(`invalid login ${JSON.stringify(handle)}: 4-8 chars, latin/digits/underscore`);
  process.exit(1);
}

const db = JSON.parse(fs.readFileSync(DB, 'utf-8'));
if (!Array.isArray(db.users)) {
  console.error('not a valid database: users[] missing');
  process.exit(1);
}
if (db.users.length === 0 && process.env.ALLOW_EMPTY !== '1') {
  console.error('database has no users; set ALLOW_EMPTY=1 to seed the first account');
  process.exit(1);
}

const existing = db.users.find(
  (u) => String(u.login || '').trim().toLowerCase() === handle,
);

const now = Date.now();
const passwordHash = crypt.hashPassword(PASSWORD);

if (existing) {
  existing.password = passwordHash;
  existing.isAdmin = true;
  existing.isBanned = false;
  // No e-mail on the account means no verification code step at login.
  existing.email = '';
  existing.twoFactorEnabled = false;
  existing.twoFactorCode = null;
  existing.secQuestions = [];
  console.log(`reset existing account @${existing.login}`);
} else {
  db.users.push({
    id: now,
    login: handle,
    name: 'Owner',
    email: '',
    password: passwordHash,
    bio: '',
    following: [],
    followers: [],
    twoFactorEnabled: false,
    twoFactorCode: null,
    secQuestions: [],
    isAdmin: true,
    isVerified: true,
    isRedVerified: true,
    hasAdminBadge: true,
    nftUsernames: [],
    customBadges: [],
    handleColor: null,
    bannerImg: null,
    bannerStyle: 'linear-gradient(135deg, #1d9bf0, #0044ff)',
    avatarImg: null,
    pinnedPostId: null,
    points: 1000000,
    inventory: [],
    receivedGifts: [],
    sentGifts: [],
    previousLogins: [],
    createdAt: new Date().toISOString(),
    lastSeen: now,
  });
  console.log(`created account @${handle}`);
}

// Any session issued to this handle before the password change is now invalid.
if (Array.isArray(db.sessions)) {
  const before = db.sessions.length;
  db.sessions = db.sessions.filter((s) => s.login !== handle);
  if (before !== db.sessions.length) {
    console.log(`revoked ${before - db.sessions.length} existing session(s)`);
  }
}

const json = JSON.stringify(db, null, 2);
fs.writeFileSync(DB, json, 'utf-8');
fs.writeFileSync(BAK, json, 'utf-8');

const user = db.users.find(
  (u) => String(u.login || '').trim().toLowerCase() === handle,
);

console.log('');
console.log('  login    :', user.login);
console.log('  admin    :', user.isAdmin === true);
console.log('  email    :', user.email === '' ? '(none — no e-mail code at login)' : user.email);
console.log('  2FA      :', user.twoFactorEnabled ? 'on' : 'off');
console.log('  points   :', user.points);
console.log('  id       :', user.id);
console.log('  users now:', db.users.length);
