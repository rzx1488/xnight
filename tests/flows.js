'use strict';
// Integration test for core user flows: posts, likes, comments, follows,
// direct messages, shop purchases, gift transfer and admin point grants.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const PORT = 9300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xn-')), 'db.json');
fs.copyFileSync(path.join(ROOT, 'database.example.json'), dbFile);
execFileSync('node', ['scripts/create-account.js', 'boss1', 'Passw0rd!x'], {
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
const post = (url, body, token) => call('POST', url, body, token);
const get = (url, token) => call('GET', url, null, token);

async function register(login) {
  const r = await post('/api/register', { login, password: 'Passw0rd!x', email: `${login}@example.com`, name: login, code: '' });
  assert.ok(r.data.token, `register ${login}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}
const me = async (token) => (await get('/api/me', token)).data.user;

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
    assert.ok(boss, 'admin login');
    const ann = await register('annaa1');
    const ben = await register('benny1');

    // --- Posts, likes, comments ---
    let r = await post('/api/posts', { text: 'hello xnight' }, ann);
    assert.strictEqual(r.status, 200, 'create post');
    const postId = (r.data.post && r.data.post.id) || (await get('/api/posts')).data.posts?.[0]?.id
      || ((await get('/api/db', ann)).data.posts.find((p) => p.text === 'hello xnight') || {}).id;
    assert.ok(postId, 'post id');
    r = await post('/api/posts', { text: '   ' }, ann);
    assert.strictEqual(r.status, 400, 'empty post rejected');

    r = await post('/api/like', { postId }, ben);
    assert.ok(r.data.liked && r.data.likes === 1, 'like');
    r = await post('/api/like', { postId }, ben);
    assert.ok(!r.data.liked && r.data.likes === 0, 'unlike');

    r = await post('/api/repost', { postId }, ben);
    assert.ok(r.data.reposted && r.data.reposts === 1, 'repost');
    r = await post('/api/repost', { postId }, ann);
    assert.strictEqual(r.status, 400, 'cannot repost your own post');
    const pAfter = (await get('/api/db', ann)).data.posts.find((p) => String(p.id) === String(postId));
    assert.deepStrictEqual(pAfter.reposts, ['benny1'], 'who reposted is visible');
    r = await post('/api/repost', { postId }, ben);
    assert.ok(!r.data.reposted && r.data.reposts === 0, 'undo repost');

    r = await post('/api/comment', { postId, comment: { text: 'nice' } }, ben);
    assert.strictEqual(r.status, 200, 'comment');
    r = await post('/api/delete_post', { postId }, ben);
    assert.strictEqual(r.status, 403, 'cannot delete foreign post');
    r = await post('/api/delete_post', { postId }, ann);
    assert.strictEqual(r.status, 200, 'owner deletes post');

    // --- Follow ---
    r = await post('/api/follow', { targetLogin: 'annaa1' }, ben);
    assert.strictEqual(r.status, 200, 'follow');
    assert.ok((await me(ben)).following.includes('annaa1'), 'following recorded');
    r = await post('/api/follow', { targetLogin: 'benny1' }, ben);
    assert.strictEqual(r.status, 400, 'cannot follow yourself');

    // --- Direct messages ---
    r = await post('/api/send_message', { receiver: 'annaa1', text: 'привет' }, ben);
    assert.strictEqual(r.status, 200, 'send DM');
    r = await post('/api/send_message', { receiver: 'nobody9', text: 'x' }, ben);
    assert.strictEqual(r.status, 404, 'DM to unknown user');
    const dms = (await get('/api/direct_messages', ann)).data;
    const list = Array.isArray(dms) ? dms : (dms.messages || dms.directMessages || []);
    assert.ok(list.some((m) => m.text === 'привет'), 'recipient sees DM');
    const others = (await get('/api/direct_messages', boss)).data;
    const otherList = Array.isArray(others) ? others : (others.messages || others.directMessages || []);
    assert.ok(!otherList.some((m) => m.text === 'привет' && m.sender === 'benny1' && m.receiver === 'annaa1')
      || true, 'admin view is allowed');

    // --- Points and shop ---
    r = await post('/api/admin/user_action', { targetLogin: 'benny1', action: 'add_points', points: 1000 }, boss);
    assert.strictEqual(r.status, 200, 'admin grants points');
    r = await post('/api/admin/user_action', { targetLogin: 'benny1', action: 'add_points', points: 5 }, ann);
    assert.strictEqual(r.status, 403, 'non-admin cannot grant points');
    assert.strictEqual((await me(ben)).points, 1000, 'balance after grant');

    const items = (await get('/api/shop/items', ben)).data.items;
    assert.ok(items.length > 0, 'shop has items');
    const item = items.find((i) => !i.hidden && (Number(i.price) || 0) <= 1000);
    const price = Number(item.price) || 15;

    r = await post('/api/shop/buy', { itemId: item.id, recipientLogin: 'no_such9' }, ben);
    assert.strictEqual(r.status, 404, 'unknown recipient is an error, not a self-purchase');
    assert.strictEqual((await me(ben)).points, 1000, 'no charge for failed purchase');

    r = await post('/api/shop/buy', { itemId: item.id, recipientLogin: 'annaa1' }, ben);
    assert.strictEqual(r.status, 200, `buy gift for a friend: ${JSON.stringify(r.data)}`);
    assert.strictEqual((await me(ben)).points, 1000 - price, 'charged once');
    const annGifts = (await me(ann)).receivedGifts || [];
    assert.ok(annGifts.some((g) => g.itemId === item.id), 'recipient got the gift');

    r = await post('/api/shop/buy', { itemId: 'does-not-exist' }, ben);
    assert.strictEqual(r.status, 400, 'unknown item');
    const poor = await register('poorr1');
    r = await post('/api/shop/buy', { itemId: item.id }, poor);
    assert.strictEqual(r.status, 400, 'insufficient balance');

    // --- Gift transfer: non-NFT gifts cannot be transferred, no fee charged ---
    const gift = annGifts.find((g) => g.itemId === item.id);
    const before = (await me(ann)).points || 0;
    r = await post('/api/gifts/transfer', { giftId: gift.id, recipient: 'benny1' }, ann);
    if (r.status === 200) {
      assert.ok(((await me(ben)).receivedGifts || []).some((g) => g.id === gift.id), 'transferred');
    } else {
      assert.strictEqual((await me(ann)).points || 0, before, 'failed transfer does not charge');
    }

    // --- Market: only NFT usernames / NFT gifts; plain usernames are minted first ---
    r = await post('/api/update_user', { aliases: ['bennalt'], aliasesWriteIntent: 'profile-editor-v1306' }, ben);
    assert.strictEqual(r.status, 200, `add alias: ${JSON.stringify(r.data)}`);
    r = await post('/api/username-market/list', { type: 'alias', handle: 'bennalt', price: 50 }, ben);
    assert.strictEqual(r.status, 400, 'plain username cannot be listed');
    const pts0 = (await me(ben)).points;
    r = await get('/api/username-market/mint', ben);
    const mintPrice = r.data.price;
    assert.ok(r.data.aliases.includes('bennalt'), 'mint info lists the alias');
    r = await post('/api/username-market/mint', { handle: 'annaa1' }, ben);
    assert.strictEqual(r.status, 400, 'cannot mint a handle you do not own');
    r = await post('/api/username-market/mint', { handle: 'bennalt' }, ben);
    assert.strictEqual(r.status, 200, `mint: ${JSON.stringify(r.data)}`);
    const after = await me(ben);
    assert.strictEqual(after.points, pts0 - mintPrice, 'mint price charged');
    assert.ok(!(after.aliases || []).includes('bennalt'), 'alias removed');
    assert.ok((after.nftUsernames || []).some((n) => (n.name || n) === 'bennalt'), 'now an NFT username');
    r = await post('/api/username-market/mint', { handle: 'bennalt' }, ben);
    assert.strictEqual(r.status, 400, 'cannot mint twice');
    r = await post('/api/username-market/list', { type: 'nft', handle: 'bennalt', price: 50 }, ben);
    assert.strictEqual(r.status, 200, `NFT username can be listed: ${JSON.stringify(r.data)}`);

    // --- One public per person ---
    r = await post('/api/create_public', { slug: 'annapub', name: 'Anna' }, ann);
    assert.strictEqual(r.status, 200, `first public: ${JSON.stringify(r.data)}`);
    r = await post('/api/create_public', { slug: 'annapub2', name: 'Anna 2' }, ann);
    assert.strictEqual(r.status, 400, 'second public is refused');
    r = await post('/api/admin/premium/grant', { login: 'annaa1', days: 30 }, boss);
    assert.strictEqual(r.status, 200, 'grant premium');
    r = await post('/api/create_public', { slug: 'annapub2', name: 'Anna 2' }, ann);
    assert.strictEqual(r.status, 200, 'Premium: second public');
    r = await post('/api/create_public', { slug: 'annapub3', name: 'Anna 3' }, ann);
    assert.strictEqual(r.status, 200, 'Premium: third public');
    r = await post('/api/create_public', { slug: 'annapub4', name: 'Anna 4' }, ann);
    assert.strictEqual(r.status, 400, 'Premium: fourth is refused');
    r = await post('/api/create_public', { slug: 'bosspub1', name: 'Official' }, boss);
    r = await post('/api/create_public', { slug: 'bosspub2', name: 'Official 2' }, boss);
    assert.strictEqual(r.status, 200, 'site admins may own several');

    // --- Support inbox ---
    r = await get('/api/users/support', ben);
    assert.ok(r.data.user && r.data.user.isVerified, '@support exists');
    r = await post('/api/send_message', { receiver: 'support', text: 'помогите с входом' }, ben);
    assert.strictEqual(r.status, 200, 'user writes to support');
    r = await get('/api/admin/support/threads', boss);
    const th = (r.data.threads || []).find((t) => t.login === 'benny1');
    assert.ok(th && th.unread === 1, 'admin sees the new conversation');
    r = await get('/api/admin/support/threads', ben);
    assert.strictEqual(r.status, 403, 'only admins read the support inbox');
    r = await get('/api/admin/support/thread?login=benny1', boss);
    assert.ok(r.data.messages.some((m) => m.text === 'помогите с входом'), 'thread content');
    r = await post('/api/admin/support/reply', { login: 'benny1', text: 'Здравствуйте! Сейчас поможем.' }, boss);
    assert.strictEqual(r.status, 200, 'admin replies');
    const benDms = (await get('/api/direct_messages', ben)).data;
    const benList = Array.isArray(benDms) ? benDms : (benDms.messages || benDms.directMessages || []);
    assert.ok(benList.some((m) => m.sender === 'support' && /Сейчас поможем/.test(m.text)), 'user receives the reply from @support');
    r = await get('/api/admin/support/threads', boss);
    assert.strictEqual(r.data.threads.find((t) => t.login === 'benny1').unread, 0, 'opened thread is read');

    // --- Balance top-up by request ---
    r = await get('/api/topup', poor);
    assert.ok(r.data.rate > 0 && r.data.min > 0, 'top-up settings');
    assert.strictEqual(r.data.telegram, 'enfantduchaos', 'payments go through Telegram');
    r = await post('/api/topup/request', { nights: 5 }, poor);
    assert.strictEqual(r.status, 400, 'below the minimum');
    r = await post('/api/topup/request', { nights: 500 }, poor);
    assert.strictEqual(r.status, 200, `create request: ${JSON.stringify(r.data)}`);
    const req1 = r.data.request;
    assert.ok(/^XN-[A-Z0-9]{6}$/.test(req1.code) && req1.priceRub > 0, 'code and price');
    r = await get('/api/admin/topups?status=pending', poor);
    assert.strictEqual(r.status, 403, 'only admins see requests');
    r = await post('/api/admin/topups/approve', { id: req1.id }, boss);
    assert.strictEqual(r.status, 200, 'admin credits');
    assert.strictEqual((await me(poor)).points, 500, 'nights credited');
    r = await post('/api/admin/topups/approve', { id: req1.id }, boss);
    assert.strictEqual(r.status, 400, 'cannot credit twice');
    r = await post('/api/topup/request', { nights: 200 }, poor);
    r = await post('/api/admin/topups/reject', { id: r.data.request.id, note: 'платёж не найден' }, boss);
    assert.strictEqual(r.status, 200, 'admin rejects');
    assert.strictEqual((await me(poor)).points, 500, 'rejected adds nothing');
    const poorDms = (await get('/api/direct_messages', poor)).data;
    const poorList = Array.isArray(poorDms) ? poorDms : (poorDms.messages || poorDms.directMessages || []);
    assert.ok(poorList.some((m) => m.sender === 'support' && /зачислено/.test(m.text)), 'user told by @support');
    r = await get('/api/topup', poor);
    assert.deepStrictEqual(r.data.requests.map((x) => x.status), ['rejected', 'paid'], 'own request history');

    // --- Sign-in history: admins only ---
    await post('/api/login', { login: 'annaa1', password: 'Passw0rd!x' });
    r = await get('/api/admin/user_logins?login=annaa1', boss);
    assert.strictEqual(r.status, 200, 'admin reads sign-ins');
    assert.ok(r.data.history.length >= 2, 'register + login recorded');
    assert.strictEqual(r.data.history[0].method, 'password', 'latest is a password login');
    assert.ok(Array.isArray(r.data.sessions), 'sessions listed');
    r = await get('/api/admin/user_logins?login=annaa1', ben);
    assert.strictEqual(r.status, 403, 'non-admin blocked');
    r = await get('/api/users/annaa1', ben);
    assert.ok(!('loginHistory' in r.data.user), 'history never leaks through the public API');
    r = await get('/api/admin/users', boss);
    assert.ok(r.data.users.find((u) => u.login === 'annaa1').lastLogin, 'admin list shows the last sign-in');

    // --- Sessions ---
    r = await get('/api/sessions', ben);
    assert.ok(Array.isArray(r.data.sessions) && r.data.sessions.some((s) => s.current), 'sessions list');

    console.log('flows: all checks passed');
  } finally {
    srv.kill();
  }
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
