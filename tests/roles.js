'use strict';
// Staff roles: who may hand out what, and what each role can reach.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const PORT = 10300 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xn-')), 'db.json');
fs.copyFileSync(path.join(ROOT, 'database.example.json'), dbFile);
execFileSync('node', ['scripts/create-account.js', 'ownr1', 'Passw0rd!x'], {
  cwd: ROOT, env: { ...process.env, DB_FILE: dbFile, ALLOW_EMPTY: '1' }, stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, url, body, token) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-session-token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
const post = (u, b, t) => call('POST', u, b, t);
const get = (u, t) => call('GET', u, null, t);

async function register(login) {
  const r = await post('/api/register', { login, password: 'Passw0rd!x', email: `${login}@example.com`, code: '' });
  assert.ok(r.data.token, `register ${login}`);
  return r.data.token;
}
const login = async (l) => (await post('/api/login', { login: l, password: 'Passw0rd!x' })).data.token;

(async () => {
  const srv = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT, DB_FILE: dbFile, RATE_LIMIT_ENABLED: 'false', SMTP_ENABLED: 'false', ADMIN_IDS: '', OWNER_LOGINS: 'ownr1' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 30; i++) {
      try { if ((await fetch(BASE + '/')).ok) break; } catch (_) {}
      await sleep(500);
    }
    const owner = await login('ownr1');
    let lead = await register('lead1');
    const adm = await register('admn1');
    let mod = await register('modr1');
    let usr = await register('user1');

    let r = await get('/api/admin/me', owner);
    assert.strictEqual(r.data.role, 'owner', 'configured owner');
    assert.deepStrictEqual(r.data.assignable, ['lead', 'admin', 'moderator']);

    // Owner makes a lead; a lead cannot make leads.
    r = await post('/api/admin/set_role', { login: 'lead1', role: 'lead' }, owner);
    assert.strictEqual(r.status, 200, 'owner grants lead');
    lead = await login('lead1');
    assert.strictEqual((await get('/api/me', lead)).data.user.isAdmin, true, 'lead has full admin');
    r = await post('/api/admin/set_role', { login: 'user1', role: 'lead' }, lead);
    assert.strictEqual(r.status, 403, 'lead cannot grant lead');
    r = await post('/api/admin/set_role', { login: 'ownr1', role: '' }, lead);
    assert.strictEqual(r.status, 403, 'lead cannot touch the owner');
    r = await post('/api/admin/user_action', { targetLogin: 'user1', action: 'toggle_admin' }, lead);
    assert.strictEqual(r.status, 403, 'legacy toggle_admin is owners-only');

    // Lead makes an admin and a moderator.
    assert.strictEqual((await post('/api/admin/set_role', { login: 'admn1', role: 'admin' }, lead)).status, 200);
    assert.strictEqual((await post('/api/admin/set_role', { login: 'modr1', role: 'moderator' }, lead)).status, 200);
    assert.strictEqual((await get('/api/me', adm)).data.user.isAdmin, false, 'admin is not a full admin');

    // Admin: moderators only.
    assert.strictEqual((await post('/api/admin/set_role', { login: 'user1', role: 'moderator' }, adm)).status, 200, 'admin grants moderator');
    assert.strictEqual((await post('/api/admin/set_role', { login: 'user1', role: 'admin' }, adm)).status, 403, 'admin cannot grant admin');
    assert.strictEqual((await post('/api/admin/set_role', { login: 'user1', role: '' }, adm)).status, 200, 'admin removes moderator');
    assert.strictEqual((await post('/api/admin/set_role', { login: 'lead1', role: '' }, adm)).status, 403, 'admin cannot demote a lead');
    assert.strictEqual((await get('/api/admin/users', adm)).status, 403, 'admin has no full panel');
    assert.strictEqual((await post('/api/admin/user_action', { targetLogin: 'user1', action: 'add_points', points: 10 }, adm)).status, 403, 'admin cannot grant anything');

    // Moderator: support, reports, posts — nothing else.
    mod = await login('modr1');
    assert.strictEqual((await get('/api/admin/support/threads', mod)).status, 200, 'moderator reads support');
    assert.strictEqual((await get('/api/admin/reports', mod)).status, 200, 'moderator reads reports');
    assert.strictEqual((await get('/api/admin/users', mod)).status, 403);
    assert.strictEqual((await get('/api/admin/topups', mod)).status, 403, 'top-ups are for leads and owners');
    assert.strictEqual((await post('/api/admin/set_role', { login: 'user1', role: 'moderator' }, mod)).status, 403, 'moderator cannot grant roles');
    usr = await login('user1'); // the demotion above signed user1 out
    r = await post('/api/posts', { text: 'spam' }, usr);
    const postId = r.data.post.id;
    assert.strictEqual((await post('/api/delete_post', { postId }, mod)).status, 200, 'moderator deletes any post');
    assert.strictEqual((await get('/api/admin/support/threads', usr)).status, 403, 'regular users locked out');

    // Leads and owners handle top-ups.
    assert.strictEqual((await get('/api/admin/topups', lead)).status, 200);
    assert.strictEqual((await get('/api/admin/topups', owner)).status, 200);

    // Top-up requests: SBP is not available yet; leads and owners are told.
    assert.strictEqual((await post('/api/topup/request', { nights: 500, method: 'sbp' }, usr)).status, 400, 'sbp is in development');
    r = await post('/api/topup/request', { nights: 500, method: 'crypto' }, usr);
    assert.strictEqual(r.data.request.method, 'crypto');
    const leadInbox = (await get('/api/direct_messages', lead)).data;
    assert.ok(leadInbox.some((m) => m.receiver === 'lead1' && String(m.text).includes(r.data.request.code)), 'lead is notified');
    const modInbox = (await get('/api/direct_messages', mod)).data;
    assert.ok(!modInbox.some((m) => String(m.text).includes(r.data.request.code)), 'moderators are not');

    // Demotion revokes the sessions that carried the old rights.
    assert.strictEqual((await post('/api/admin/set_role', { login: 'lead1', role: '' }, owner)).status, 200, 'owner removes lead');
    assert.strictEqual((await get('/api/admin/topups', lead)).status, 401, 'old lead token is gone');

    console.log('roles: all checks passed');
  } finally {
    srv.kill();
  }
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
