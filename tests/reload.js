'use strict';
// Site-wide reload signals: `hello` carries the server epoch, admin changes to
// site settings broadcast `force_reload`, ordinary admin actions do not.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
const PORT = 9900 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xn-')), 'db.json');
fs.copyFileSync(path.join(ROOT, 'database.example.json'), dbFile);
execFileSync('node', ['scripts/create-account.js', 'boss1', 'Passw0rd!x'], {
  cwd: ROOT, env: { ...process.env, DB_FILE: dbFile, ALLOW_EMPTY: '1' }, stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
    cwd: ROOT,
    env: { ...process.env, PORT, DB_FILE: dbFile, RATE_LIMIT_ENABLED: 'false', SMTP_ENABLED: 'false', ADMIN_IDS: '' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 30; i++) {
      try { if ((await fetch(BASE + '/')).ok) break; } catch (_) {}
      await sleep(500);
    }
    const boss = (await post('/api/login', { login: 'boss1', password: 'Passw0rd!x' })).data.token;
    const user = (await post('/api/register', { login: 'userr1', password: 'Passw0rd!x', email: 'u@example.com', code: '' })).data.token;
    assert.ok(boss && user, 'tokens');

    const frames = [];
    const sock = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(user)}`);
    sock.on('message', (m) => { try { frames.push(JSON.parse(m.toString())); } catch (_) {} });
    await new Promise((r) => sock.once('open', r));
    await sleep(200);
    const hello = frames.find((f) => f.type === 'hello');
    assert.ok(hello && hello.epoch, 'hello frame with epoch');

    // Ordinary admin action: no reload.
    await post('/api/admin/user_action', { targetLogin: 'userr1', action: 'add_points', points: 5 }, boss);
    await sleep(3000);
    assert.ok(!frames.some((f) => f.type === 'force_reload'), 'points grant does not reload the site');

    // Site setting: casino open/closed -> one debounced reload, tagged with the admin.
    let r = await post('/api/casino/admin/settings', { maintenance: true }, boss);
    assert.strictEqual(r.status, 200, `casino settings: ${JSON.stringify(r.data)}`);
    r = await post('/api/casino/admin/settings', { maintenance: false }, boss);
    await sleep(3200);
    const reloads = frames.filter((f) => f.type === 'force_reload');
    assert.strictEqual(reloads.length, 1, 'two quick changes -> one reload');
    assert.strictEqual(reloads[0].by, 'boss1', 'reload names the admin');

    // A non-admin cannot trigger it.
    r = await post('/api/casino/admin/settings', { maintenance: true }, user);
    assert.strictEqual(r.status, 403, 'non-admin blocked');
    await sleep(3000);
    assert.strictEqual(frames.filter((f) => f.type === 'force_reload').length, 1, 'no reload from a rejected request');

    sock.close();
    console.log('reload: all checks passed');
  } finally {
    srv.kill();
  }
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
