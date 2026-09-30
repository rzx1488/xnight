'use strict';

/**
 * One pass over stored data at start-up: media fields that are not a safe
 * URL (see lib/safe.js) are cleared, ids used in inline handlers are made
 * plain, and fields users could grant themselves before are dropped. Records
 * written before the routes validated input would otherwise keep serving
 * script to every viewer.
 */

const db = require('./db');
const log = require('./log');
const safe = require('./safe');

function cleanMedia(obj, key, opts) {
  if (!obj || obj[key] == null || obj[key] === '') return 0;
  const v = safe.mediaOrNull(obj[key], { externalize: false, allowData: true, ...opts });
  if (v === obj[key]) return 0;
  obj[key] = v;
  return 1;
}

function run() {
  const doc = db.get();
  let changed = 0;

  for (const u of doc.users || []) {
    changed += cleanMedia(u, 'avatarImg');
    changed += cleanMedia(u, 'bannerImg');
    if (u.bannerStyle != null && safe.cssBackground(u.bannerStyle, null) !== u.bannerStyle) {
      u.bannerStyle = null;
      changed += 1;
    }
    if (u.handleColor != null && safe.hex(u.handleColor, null) !== String(u.handleColor).toLowerCase()) {
      u.handleColor = null;
      changed += 1;
    }
    for (const b of Array.isArray(u.customBadges) ? u.customBadges : []) {
      changed += cleanMedia(b, 'icon');
      if (b && b.color && !safe.hex(b.color)) { b.color = '#1d9bf0'; changed += 1; }
    }
    const hb = u.profileSurface && u.profileSurface.headerBackground;
    if (hb) changed += cleanMedia(hb, 'imageData');
  }

  for (const p of doc.posts || []) {
    changed += cleanMedia(p, 'image');
    changed += cleanMedia(p, 'video');
    changed += cleanMedia(p, 'avatarImg');
    changed += cleanMedia(p, 'authorAvatar');
    for (const c of Array.isArray(p.commentsList) ? p.commentsList : []) {
      changed += cleanMedia(c, 'image');
      if (c && c.id != null && !safe.id(c.id, null)) { c.id = `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`; changed += 1; }
    }
  }

  for (const pub of doc.publics || []) {
    changed += cleanMedia(pub, 'avatarImg');
    changed += cleanMedia(pub, 'bannerImg');
    if (pub.bannerStyle != null && safe.cssBackground(pub.bannerStyle, null) !== pub.bannerStyle) {
      pub.bannerStyle = 'linear-gradient(135deg, #1d9bf0, #0044ff)';
      changed += 1;
    }
  }

  for (const m of doc.directMessages || []) {
    changed += cleanMedia(m, 'image', { allowData: true });
    if (m && m.id != null && !safe.id(m.id, null)) { m.id = `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`; changed += 1; }
  }

  for (const n of doc.notifications || []) {
    if (n && !safe.id(n.id, null)) { n.id = `n_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`; changed += 1; }
    for (const k of ['text', 'message', 'title', 'html']) {
      if (n && k in n) { delete n[k]; changed += 1; }
    }
  }

  if (changed) {
    log.warn(`sanitize: cleaned ${changed} stored field(s) that were not safe to render`);
    db.save();
  }
  return changed;
}

module.exports = { run };
