'use strict';
// Integration test: register without e-mail code, enable TOTP (with QR), log in with TOTP.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const crypt = require('../lib/crypto');

const PORT = 8200 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xn-')), 'db.json');
fs.copyFileSync(path.join(__dirname, '..', 'database.example.json'), dbFile);

const post = async (url, body, token) => {
  const res = await fetch(BASE + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-session-token': token } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

(async () => {
  const srv = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT, DB_FILE: dbFile, RATE_LIMIT_ENABLED: 'false', SMTP_ENABLED: 'false' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 30; i++) {
      try { if ((await fetch(BASE + '/')).ok) break; } catch (_) {}
      await new Promise((r) => setTimeout(r, 500));
    }
    const creds = { login: 'tester1', password: 'Passw0rd!x', email: 'tester1@example.com', name: 'Tester' };

    let r = await post('/api/send_email_code', creds);
    assert.strictEqual(r.data.skipCode, true, 'e-mail code must be skipped');

    r = await post('/api/register', { ...creds, code: '' });
    assert.ok(r.data.user, 'register should succeed without a code: ' + JSON.stringify(r.data));
    const token = r.data.token || r.data.sessionToken || (r.data.session && r.data.session.token);
    assert.ok(token, 'register should return a session token');

    r = await post('/api/login', { login: creds.login, password: creds.password });
    assert.ok(!r.data.requiresEmailCode, 'login must not ask for an e-mail code');
    assert.ok(r.data.user && !r.data.requires2FA, 'login without 2FA succeeds directly');

    r = await post('/api/generate_totp_secret', {}, token);
    assert.ok(r.data.secret && /^otpauth:\/\/totp\//.test(r.data.otpauth), 'otpauth uri');
    assert.ok(/<svg/.test(r.data.qr), 'qr svg');
    const secret = r.data.secret;

    r = await post('/api/save_2fa', { secret, code: '000000' }, token);
    assert.strictEqual(r.status, 400, 'wrong code must be rejected');

    r = await post('/api/save_2fa', { secret, code: crypt.totpAt(secret, Math.floor(Date.now() / 30000)) }, token);
    assert.ok(r.data.success, 'enable TOTP');

    r = await post('/api/login', { login: creds.login, password: creds.password });
    assert.strictEqual(r.data.requires2FA, true);
    assert.strictEqual(r.data.totp, true);
    assert.ok(!r.data.token, 'no token before the second factor');
    const pending = r.data.pending2fa;

    r = await post('/api/verify_2fa', { login: creds.login, pin: '000000', pending2fa: pending });
    assert.strictEqual(r.status, 400, 'wrong TOTP rejected');

    r = await post('/api/verify_2fa', { login: creds.login, pin: crypt.totpAt(secret, Math.floor(Date.now() / 30000)), pending2fa: pending });
    assert.ok(r.data.success && r.data.user, 'TOTP login');

    r = await post('/api/save_2fa', { disable: true, code: '000000' }, token);
    assert.strictEqual(r.status, 400, 'disable needs a valid code');

    console.log('auth-flow: all checks passed');
  } finally {
    srv.kill();
  }
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
