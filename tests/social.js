'use strict';
// Stories, reactions, polls, daily bonus and trends.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const PORT = 10700 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xn-')), 'db.json');
fs.copyFileSync(path.join(ROOT, 'database.example.json'), dbFile);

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
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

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
    const a = await register('alice1');
    const b = await register('bobby1');

    // Stories
    let r = await post('/api/stories', { media: PNG, text: 'привет' }, a);
    assert.strictEqual(r.status, 200, 'story created');
    const sid = r.data.story.id;
    assert.ok(r.data.story.media.startsWith('/uploads/public/'), 'media stored as a file');
    assert.strictEqual((await post('/api/stories', {}, a)).status, 400, 'empty story refused');
    r = await get('/api/stories', b);
    assert.strictEqual(r.data.groups.length, 1);
    assert.strictEqual(r.data.groups[0].allViewed, false, 'unwatched for bob');
    await post(`/api/stories/${sid}/view`, null, b);
    r = await get('/api/stories', b);
    assert.strictEqual(r.data.groups[0].allViewed, true, 'watched after view');
    assert.strictEqual((await get(`/api/stories/${sid}/viewers`, b)).status, 403, 'only the author sees viewers');
    r = await get(`/api/stories/${sid}/viewers`, a);
    assert.deepStrictEqual(r.data.viewers.map((v) => v.login), ['bobby1']);
    assert.strictEqual((await post(`/api/stories/${sid}/delete`, null, b)).status, 403, 'cannot delete others');
    assert.strictEqual((await post(`/api/stories/${sid}/delete`, null, a)).status, 200);
    assert.strictEqual((await get('/api/stories', b)).data.groups.length, 0);

    // Polls and reactions
    r = await post('/api/posts', { text: 'Кто лучший? #xnight', poll: { options: ['Я', 'Ты', ''] } }, a);
    assert.strictEqual(r.status, 200, 'post with poll');
    const pid = r.data.post.id;
    assert.strictEqual(r.data.post.poll.options.length, 2, 'empty options dropped');
    assert.strictEqual((await post('/api/posts', { text: 'q', poll: { options: ['one'] } }, a)).status, 400, 'one option refused');
    r = await post(`/api/posts/${pid}/vote`, { option: 1 }, b);
    assert.deepStrictEqual(r.data.poll.counts, [0, 1]);
    assert.strictEqual((await post(`/api/posts/${pid}/vote`, { option: 0 }, b)).status, 400, 'one vote per person');
    assert.deepStrictEqual((await get('/api/polls/mine', b)).data.votes, { [pid]: 1 });
    r = await post(`/api/posts/${pid}/react`, { emoji: '🔥' }, b);
    assert.deepStrictEqual(r.data.reactions, { '🔥': ['bobby1'] });
    r = await post(`/api/posts/${pid}/react`, { emoji: '😂' }, b);
    assert.deepStrictEqual(r.data.reactions, { '😂': ['bobby1'] }, 'switching moves the reaction');
    r = await post(`/api/posts/${pid}/react`, { emoji: '😂' }, b);
    assert.deepStrictEqual(r.data.reactions, {}, 'same again removes it');
    assert.strictEqual((await post(`/api/posts/${pid}/react`, { emoji: '💩' }, b)).status, 400);

    // Voice message (audio DM)
    const TINY_AUDIO = 'data:audio/webm;base64,GkXfo0AAAAAAAAAA';
    r = await post('/api/send_message', { receiver: 'bobby1', audio: TINY_AUDIO, audioMs: 3200 }, a);
    assert.strictEqual(r.status, 200, 'voice message sent');
    let dms = (await get('/api/direct_messages', b)).data;
    const voice = dms.find((m) => m.audio);
    assert.ok(voice && voice.audio.startsWith('data:audio/'), 'audio stored inline');
    assert.strictEqual(voice.audioMs, 3200, 'duration kept');
    assert.strictEqual((await post('/api/send_message', { receiver: 'bobby1' }, a)).status, 400, 'empty message refused');

    // Daily bonus
    r = await get('/api/daily', a);
    assert.strictEqual(r.data.available, true);
    const before = (await get('/api/me', a)).data.user.points || 0;
    r = await post('/api/daily/claim', null, a);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.balance, before + r.data.reward, 'nights credited');
    assert.strictEqual((await post('/api/daily/claim', null, a)).status, 400, 'once a day');

    // Edit post
    r = await post('/api/posts', { text: 'original text' }, a);
    const epid = r.data.post.id;
    r = await post('/api/edit_post', { postId: epid, text: 'edited text' }, a);
    assert.strictEqual(r.status, 200, 'author edits');
    assert.strictEqual(r.data.post.text, 'edited text');
    assert.ok(r.data.post.editedAt, 'editedAt set');
    assert.strictEqual((await post('/api/edit_post', { postId: epid, text: 'hijack' }, b)).status, 403, 'non-author cannot edit');

    // Block
    r = await post('/api/block', { login: 'bobby1' }, a);
    assert.strictEqual(r.status, 200, 'block ok');
    assert.ok(r.data.blocked.includes('bobby1'));
    assert.strictEqual((await post('/api/send_message', { receiver: 'bobby1', text: 'hi' }, a)).status, 403, 'blocker cannot DM');
    assert.strictEqual((await post('/api/send_message', { receiver: 'alice1', text: 'hi' }, b)).status, 403, 'blocked cannot DM back');
    // Blocked list must not leak to others.
    const pubView = (await get('/api/db', b)).data.users.find((u) => u.login === 'alice1');
    assert.ok(!pubView || pubView.blocked === undefined, 'blocked list hidden from others');
    assert.strictEqual((await post('/api/unblock', { login: 'bobby1' }, a)).status, 200, 'unblock ok');
    assert.strictEqual((await post('/api/send_message', { receiver: 'bobby1', text: 'hi again' }, a)).status, 200, 'DM works after unblock');

    // Trends
    r = await get('/api/trends');
    assert.ok(r.data.trends.some((t) => t.tag.toLowerCase() === 'xnight'), 'hashtag trends');

    console.log('social: all checks passed');
  } finally {
    srv.kill();
  }
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
