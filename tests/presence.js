'use strict';
// Integration test for online presence: heartbeat, socket close, multiple tabs,
// invisible mode and the "who can see my online status" privacy setting.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const WebSocket = require('ws');

const PORT = 8700 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xn-')), 'db.json');
fs.copyFileSync(path.join(__dirname, '..', 'database.example.json'), dbFile);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, url, body, token) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-session-token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
const post = (url, body, token) => call('POST', url, body, token);
const get = (url, token) => call('GET', url, null, token);

async function register(login) {
  const r = await post('/api/register', { login, password: 'Passw0rd!x', email: `${login}@example.com`, name: login, code: '' });
  assert.ok(r.data.token, `register ${login}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

const lastSeenAs = async (viewerToken, handle) => (await get(`/api/users/${handle}`, viewerToken)).data.user.lastSeen;
const isFresh = (ts) => typeof ts === 'number' && Date.now() - ts < 10000;

function openSocket(token) {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(token)}`);
    sock.once('open', () => resolve(sock));
    sock.once('error', reject);
  });
}

(async () => {
  const srv = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT, DB_FILE: dbFile, RATE_LIMIT_ENABLED: 'false', SMTP_ENABLED: 'false', ADMIN_IDS: '' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 30; i++) {
      try { if ((await fetch(BASE + '/')).ok) break; } catch (_) {}
      await sleep(500);
    }
    const alice = await register('alice1');
    const bobby = await register('bobby1');

    // 1. Heartbeat -> online for others.
    await post('/api/heartbeat', {}, alice);
    assert.ok(isFresh(await lastSeenAs(bobby, 'alice1')), 'heartbeat makes alice online');
    assert.strictEqual((await get('/api/users/alice1', bobby)).data.user.isOnline, true, 'isOnline flag');
    let online = (await get('/api/online', bobby)).data.online;
    assert.ok(online.includes('alice1'), '/api/online lists alice');

    // 2. Two tabs: closing one keeps the account online, closing the last one does not.
    const tab1 = await openSocket(alice);
    const tab2 = await openSocket(alice);
    await sleep(200);
    tab1.send(JSON.stringify({ type: 'user_offline' }));
    tab1.close();
    await sleep(300);
    online = (await get('/api/online', bobby)).data.online;
    assert.ok(online.includes('alice1'), 'second tab keeps alice online');
    tab2.close();
    await sleep(300);
    online = (await get('/api/online', bobby)).data.online;
    assert.ok(!online.includes('alice1'), 'closing the last tab makes alice offline');
    const off = (await get('/api/users/alice1', bobby)).data.user;
    assert.strictEqual(off.isOnline, false, 'server reports alice offline');
    assert.ok(typeof off.lastSeen === 'number', 'last seen time is kept');

    // 3. Invisible mode hides presence from others, not from the owner.
    await post('/api/heartbeat', {}, alice);
    let r = await post('/api/xnight/profile/bucket', { bucket: 'v13', data: { presenceMode: 'invisible' } }, alice);
    assert.ok(r.data.success, 'save v13 bucket');
    assert.strictEqual(await lastSeenAs(bobby, 'alice1'), null, 'invisible: lastSeen hidden');
    online = (await get('/api/online', bobby)).data.online;
    assert.ok(!online.includes('alice1'), 'invisible: not in /api/online');
    const self = (await get('/api/me', alice)).data.user;
    assert.ok(self && self.lastSeen !== null, 'owner still sees own lastSeen');

    // Live frames: bobby must not receive alice's heartbeats while she is invisible.
    const bobSock = await openSocket(bobby);
    const frames = [];
    bobSock.on('message', (m) => { try { frames.push(JSON.parse(m.toString())); } catch (_) {} });
    await sleep(200);
    await post('/api/heartbeat', {}, alice);
    await sleep(300);
    assert.ok(!frames.some((f) => f.type === 'user_heartbeat' && f.userHandle === 'alice1'), 'no heartbeat leak while invisible');

    // Back to online: visible again.
    await post('/api/xnight/profile/bucket', { bucket: 'v13', data: { presenceMode: 'online' } }, alice);
    await post('/api/heartbeat', {}, alice);
    await sleep(300);
    assert.ok(isFresh(await lastSeenAs(bobby, 'alice1')), 'online mode: visible again');
    assert.ok(frames.some((f) => f.type === 'user_heartbeat' && f.userHandle === 'alice1'), 'heartbeat delivered when visible');

    // 4. Privacy "nobody" hides presence, including in /api/db.
    r = await post('/api/update_user', { privacy: { whoCanSeeOnline: 'nobody' } }, alice);
    assert.ok(r.status === 200, 'update privacy');
    await post('/api/heartbeat', {}, alice);
    assert.strictEqual(await lastSeenAs(bobby, 'alice1'), null, 'privacy nobody: lastSeen hidden');
    const dbUsers = (await get('/api/db', bobby)).data.users;
    const a = dbUsers.find((u) => u.login === 'alice1');
    assert.strictEqual(a.lastSeen, null, 'privacy nobody: /api/db does not re-add lastSeen');
    bobSock.close();

    console.log('presence: all checks passed');
  } finally {
    srv.kill();
  }
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
