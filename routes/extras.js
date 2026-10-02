'use strict';

/**
 * Smaller social features:
 *
 *   POST /api/posts/:id/react   { emoji }   one reaction per person, same one again removes it
 *   POST /api/posts/:id/vote    { option }  one vote per person per poll, final
 *   GET  /api/polls/mine                    { postId: option } for the caller
 *   GET  /api/daily                         daily bonus state
 *   POST /api/daily/claim                   takes today's bonus
 *   GET  /api/trends                        hashtags of the last 7 days
 */

const crypto = require('crypto');
const express = require('express');

const db = require('../lib/db');
const helpers = require('../lib/helpers');
const ws = require('../lib/websocket');
const rateLimit = require('../lib/middleware/rateLimit');
const { requireAuth } = require('../lib/middleware/auth');
const { badRequest, notFound } = require('../lib/middleware/errors');

const router = express.Router();

const findPost = (id) => db.get().posts.find((p) => String(p.id) === String(id));

// ---------------------------------------------------------------- reactions
const REACTIONS = ['🔥', '😂', '😍', '😮', '😢', '👏'];

router.post('/posts/:id/react', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.params.id);
  if (!post) return notFound(res, 'Пост не найден');
  const emoji = String(req.body && req.body.emoji || '');
  if (!REACTIONS.includes(emoji)) return badRequest(res, 'Такой реакции нет');
  const me = helpers.normHandle(req.user.login);
  if (!post.reactions || typeof post.reactions !== 'object') post.reactions = {};
  const had = Array.isArray(post.reactions[emoji]) && post.reactions[emoji].includes(me);
  // One reaction per person: drop any previous one first.
  for (const key of Object.keys(post.reactions)) {
    post.reactions[key] = (post.reactions[key] || []).filter((l) => l !== me);
    if (!post.reactions[key].length) delete post.reactions[key];
  }
  if (!had) post.reactions[emoji] = [...(post.reactions[emoji] || []), me];
  db.save();
  ws.invalidate('posts', { postId: String(post.id), action: 'updated' });
  res.json({ success: true, reactions: post.reactions, mine: had ? null : emoji });
});

// ------------------------------------------------------------------- polls
function pollVotes() {
  const doc = db.get();
  if (!doc.pollVotes || typeof doc.pollVotes !== 'object') doc.pollVotes = {};
  return doc.pollVotes;
}

router.post('/posts/:id/vote', requireAuth, rateLimit.write(), (req, res) => {
  const post = findPost(req.params.id);
  if (!post || !post.poll || !Array.isArray(post.poll.options)) return notFound(res, 'Опрос не найден');
  const option = Number(req.body && req.body.option);
  if (!Number.isInteger(option) || option < 0 || option >= post.poll.options.length) return badRequest(res, 'Нет такого варианта');
  const me = helpers.normHandle(req.user.login);
  const votes = pollVotes();
  const key = String(post.id);
  if (!votes[key]) votes[key] = {};
  if (votes[key][me] != null) return badRequest(res, 'Вы уже проголосовали');
  votes[key][me] = option;
  // Counts live on the post (public); who voted for what stays private.
  const counts = post.poll.options.map(() => 0);
  for (const v of Object.values(votes[key])) if (counts[v] != null) counts[v] += 1;
  post.poll.counts = counts;
  post.poll.total = counts.reduce((a, b) => a + b, 0);
  db.save();
  ws.invalidate('posts', { postId: key, action: 'updated' });
  res.json({ success: true, poll: post.poll, mine: option });
});

router.get('/polls/mine', requireAuth, (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const out = {};
  for (const [postId, byUser] of Object.entries(pollVotes())) {
    if (byUser && byUser[me] != null) out[postId] = byUser[me];
  }
  res.json({ success: true, votes: out });
});

// ------------------------------------------------------------- daily bonus
// Days turn over at midnight Moscow time; a missed day resets the streak.
const DAY_MS = 24 * 3600 * 1000;
const MSK_MS = 3 * 3600 * 1000;
const dayOf = (ts) => Math.floor((ts + MSK_MS) / DAY_MS);

// The streak never ends: it keeps counting for every consecutive day and
// resets only when a day is missed. The first week ramps up; after that the
// daily reward keeps growing by 10 each further week, capped so it cannot
// wreck the economy. Every 7th day is a milestone with a one-time bonus.
const WEEK1 = [5, 7, 10, 12, 15, 20, 30]; // days 1..7
const DAILY_CAP = 60;
const MILESTONE_EVERY = 7;

function rewardFor(streak) {
  const n = Math.max(1, streak);
  const base = n <= WEEK1.length
    ? WEEK1[n - 1]
    : Math.min(DAILY_CAP, 30 + Math.floor((n - WEEK1.length) / 7) * 5);
  const milestone = n % MILESTONE_EVERY === 0 ? n * 2 : 0;
  return { base, milestone, total: base + milestone };
}

// A rolling window of seven days anchored on the upcoming day, so the strip
// reads as never-ending.
function strip(nextStreak) {
  const start = Math.max(1, nextStreak - 3);
  const out = [];
  for (let n = start; n < start + 7; n += 1) {
    out.push({
      n,
      reward: rewardFor(n).total,
      milestone: n % MILESTONE_EVERY === 0,
      state: n < nextStreak ? 'done' : (n === nextStreak ? 'today' : 'future'),
    });
  }
  return out;
}

function dailyState(user, now = Date.now()) {
  const d = user.daily && typeof user.daily === 'object' ? user.daily : {};
  const today = dayOf(now);
  const claimedToday = d.day === today;
  const continues = d.day === today - 1;
  const nextStreak = claimedToday ? d.streak : (continues ? (d.streak || 0) + 1 : 1);
  const r = rewardFor(nextStreak);
  return {
    available: !claimedToday,
    streak: claimedToday ? d.streak : (continues ? d.streak || 0 : 0),
    nextStreak,
    reward: r.total,
    base: r.base,
    milestone: r.milestone,
    best: helpers.toInt(d.best, 0),
    strip: strip(nextStreak),
    nextAt: (today + 1) * DAY_MS - MSK_MS,
  };
}

router.get('/daily', requireAuth, (req, res) => {
  res.json({ success: true, ...dailyState(req.user) });
});

router.post('/daily/claim', requireAuth, rateLimit.write(), (req, res) => {
  const user = req.user;
  const st = dailyState(user);
  if (!st.available) return badRequest(res, 'Бонус уже получен сегодня, приходите завтра');
  const prevBest = helpers.toInt(user.daily && user.daily.best, 0);
  user.daily = { day: dayOf(Date.now()), streak: st.nextStreak, best: Math.max(prevBest, st.nextStreak) };
  user.points = helpers.toInt(user.points, 0) + st.reward;
  db.save();
  ws.invalidate('users', { login: user.login, action: 'daily' });
  res.json({ success: true, reward: st.reward, balance: user.points, ...dailyState(user) });
});

// ------------------------------------------------------------------ trends
let trendCache = { at: 0, data: null };

router.get('/trends', (req, res) => {
  if (trendCache.data && Date.now() - trendCache.at < 5 * 60 * 1000) return res.json(trendCache.data);
  const since = Date.now() - 7 * DAY_MS;
  const tags = new Map();
  for (const p of db.get().posts) {
    if (Number(p.timestamp || 0) < since) continue;
    const seen = new Set();
    for (const m of String(p.text || '').matchAll(/#([\p{L}\p{N}_]{2,40})/gu)) {
      const tag = m[1].toLowerCase();
      if (seen.has(tag)) continue;
      seen.add(tag);
      const t = tags.get(tag) || { tag: m[1], posts: 0, likes: 0 };
      t.posts += 1;
      t.likes += Array.isArray(p.likes) ? p.likes.length : 0;
      tags.set(tag, t);
    }
  }
  const list = [...tags.values()]
    .sort((a, b) => (b.posts * 3 + b.likes) - (a.posts * 3 + a.likes))
    .slice(0, 10);
  trendCache = { at: Date.now(), data: { success: true, trends: list } };
  res.json(trendCache.data);
});

// ---------------------------------------------------------------- TURN creds
// Ephemeral WebRTC ICE servers. STUN is always returned; a TURN relay is added
// only when TURN_HOST + TURN_SECRET are configured. Credentials are short-lived
// HMAC pairs (coturn `use-auth-secret`), so they cannot be reused if scraped.
router.get('/turn', requireAuth, (req, res) => {
  const stun = String(process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302')
    .split(',').map((u) => u.trim()).filter(Boolean);
  const iceServers = [{ urls: stun }];

  const host = String(process.env.TURN_HOST || '').trim();
  const secret = String(process.env.TURN_SECRET || '').trim();
  if (host && secret) {
    const ttl = Math.max(60, Number(process.env.TURN_TTL) || 3600);
    const username = `${Math.floor(Date.now() / 1000) + ttl}:${helpers.normHandle(req.user.login)}`;
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
    const urls = [`turn:${host}:3478?transport=udp`, `turn:${host}:3478?transport=tcp`];
    if (process.env.TURN_TLS === 'true') urls.push(`turns:${host}:5349?transport=tcp`);
    iceServers.push({ urls, username, credential });
  }
  res.json({ success: true, iceServers });
});

module.exports = router;
module.exports.REACTIONS = REACTIONS;
