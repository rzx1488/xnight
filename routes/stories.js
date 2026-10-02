'use strict';

/**
 * Stories: a photo, a video or a line of text on a colour that disappears
 * after 24 hours. Authors see who watched.
 *
 *   GET  /api/stories                 active stories grouped by author
 *   POST /api/stories                 { media? (data URI), text?, bg? }
 *   POST /api/stories/:id/view        marks it watched by the caller
 *   GET  /api/stories/:id/viewers     author (or staff) only
 *   POST /api/stories/:id/delete      author or a moderator
 */

const crypto = require('crypto');
const express = require('express');

const db = require('../lib/db');
const helpers = require('../lib/helpers');
const media = require('../lib/media');
const roles = require('../lib/roles');
const ws = require('../lib/websocket');
const rateLimit = require('../lib/middleware/rateLimit');
const { requireAuth } = require('../lib/middleware/auth');
const { badRequest, notFound } = require('../lib/middleware/errors');

const router = express.Router();
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE = 20;
const MAX_TEXT = 220;
const BACKGROUNDS = ['violet', 'sunset', 'ocean', 'forest', 'night', 'rose'];

function stories() {
  const doc = db.get();
  if (!Array.isArray(doc.stories)) doc.stories = [];
  // Expired stories are dropped on access; nothing else keeps them.
  const now = Date.now();
  if (doc.stories.some((s) => s.expiresAt <= now)) doc.stories = doc.stories.filter((s) => s.expiresAt > now);
  return doc.stories;
}

const canModerate = (u) => roles.can(u, 'posts') || !!(u && u.isAdmin);

function view(s, me) {
  const mine = s.login === me;
  const views = s.views && typeof s.views === 'object' ? s.views : {};
  return {
    id: s.id,
    media: s.media || null,
    mediaType: s.mediaType || null,
    text: s.text || '',
    bg: s.bg || 'violet',
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    viewed: mine || Boolean(views[me]),
    viewsCount: mine ? Object.keys(views).length : undefined,
  };
}

router.get('/stories', requireAuth, (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const following = new Set((Array.isArray(req.user.following) ? req.user.following : []).map(helpers.normHandle));
  const groups = new Map();
  for (const s of stories()) {
    const author = helpers.findUserByLogin(s.login);
    if (!author || author.isBanned) continue;
    if (!groups.has(s.login)) {
      groups.set(s.login, {
        login: author.login,
        name: author.name || author.login,
        avatarImg: author.avatarImg || null,
        items: [],
      });
    }
    groups.get(s.login).items.push(view(s, me));
  }
  const list = [...groups.values()].map((g) => {
    g.items.sort((a, b) => a.createdAt - b.createdAt);
    g.allViewed = g.items.every((i) => i.viewed);
    g.latestAt = g.items[g.items.length - 1].createdAt;
    g.isMine = helpers.normHandle(g.login) === me;
    g.following = following.has(helpers.normHandle(g.login));
    return g;
  });
  // Mine first, then unwatched, then people I follow, newest first.
  list.sort((a, b) => (b.isMine - a.isMine)
    || (a.allViewed - b.allViewed)
    || (b.following - a.following)
    || (b.latestAt - a.latestAt));
  res.json({ success: true, groups: list });
});

router.post('/stories', requireAuth, rateLimit.limit('stories', { windowMs: 60 * 60 * 1000, max: 30 }), (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const body = req.body || {};
  const text = String(body.text || '').trim().slice(0, MAX_TEXT);
  let url = null;
  let mediaType = null;
  if (body.media) {
    const parsed = media.parseDataUri(body.media);
    if (!parsed || !/^(image|video)\//.test(parsed.mime)) return badRequest(res, 'Нужна картинка или видео');
    if (parsed.buffer.length > 25 * 1024 * 1024) return badRequest(res, 'Файл больше 25 МБ');
    url = media.externalizeDataUri(body.media);
    mediaType = parsed.mime.startsWith('video/') ? 'video' : 'image';
  }
  if (!url && !text) return badRequest(res, 'Добавьте фото, видео или текст');
  const mine = stories().filter((s) => s.login === me);
  if (mine.length >= MAX_ACTIVE) return badRequest(res, `Не больше ${MAX_ACTIVE} историй одновременно`);
  const now = Date.now();
  const story = {
    id: `st_${now}_${crypto.randomBytes(3).toString('hex')}`,
    login: me,
    media: url,
    mediaType,
    text,
    bg: BACKGROUNDS.includes(body.bg) ? body.bg : 'violet',
    createdAt: now,
    expiresAt: now + TTL_MS,
    views: {},
  };
  stories().push(story);
  db.save();
  ws.invalidate('stories', { login: me, action: 'created' });
  res.json({ success: true, story: view(story, me) });
});

router.post('/stories/:id/view', requireAuth, (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const s = stories().find((x) => x.id === req.params.id);
  if (!s) return notFound(res, 'История истекла');
  if (s.login !== me) {
    if (!s.views || typeof s.views !== 'object') s.views = {};
    if (!s.views[me]) {
      s.views[me] = Date.now();
      db.save();
    }
  }
  res.json({ success: true });
});

router.get('/stories/:id/viewers', requireAuth, (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const s = stories().find((x) => x.id === req.params.id);
  if (!s) return notFound(res, 'История истекла');
  if (s.login !== me && !canModerate(req.user)) return res.status(403).json({ error: 'Только автор видит просмотры' });
  const viewers = Object.entries(s.views || {})
    .sort((a, b) => b[1] - a[1])
    .map(([login, at]) => {
      const u = helpers.findUserByLogin(login);
      return { login: u ? u.login : login, name: u ? (u.name || u.login) : login, avatarImg: u ? u.avatarImg || null : null, at };
    });
  res.json({ success: true, viewers });
});

router.post('/stories/:id/delete', requireAuth, (req, res) => {
  const me = helpers.normHandle(req.user.login);
  const list = stories();
  const i = list.findIndex((x) => x.id === req.params.id);
  if (i === -1) return notFound(res, 'История уже удалена');
  if (list[i].login !== me && !canModerate(req.user)) return res.status(403).json({ error: 'Нельзя удалить чужую историю' });
  const [removed] = list.splice(i, 1);
  if (removed.login !== me) helpers.addAuditLog(req.user.login, 'story_delete', removed.login, removed.id);
  db.save();
  ws.invalidate('stories', { login: removed.login, action: 'deleted' });
  res.json({ success: true });
});

module.exports = router;
