'use strict';

/**
 * Database layer.
 *
 * The store is a single JSON document. The previous implementation re-read and
 * re-serialised the whole 4 MB file on every request, which dominated request
 * latency and risked losing writes.
 *
 * This module instead:
 *   - reads the file once at boot and keeps the document in memory,
 *   - hands out the live object so mutations are visible immediately,
 *   - coalesces disk writes behind a dirty flag and a timer,
 *   - writes atomically (tmp file + rename) and keeps rotating snapshots,
 *   - refuses to persist a document that lost all of its users.
 */

const fs = require('fs');
const path = require('path');

const config = require('./config');
const log = require('./log');

const DB_FILE = config.db.file;
const TMP_FILE = `${DB_FILE}.tmp`;
const BAK_FILE = `${DB_FILE}.bak`;

const DEFAULT_SHOP_ITEMS = [
  {
    id: 'original_gift_5170145012310081615',
    name: 'Подарок',
    category: 'gift',
    price: 15,
    desc: 'Эксклюзивный коллекционный подарок Telegram Originals',
    img: 'https://cdn.changes.tg/gifts/originals/5170145012310081615/Original.png',
    tgs: 'https://cdn.changes.tg/gifts/originals/5170145012310081615/Original.tgs',
    jsonUrl: 'https://cdn.changes.tg/gifts/originals/5170145012310081615/Original.json',
  },
  {
    id: 'original_gift_5170233102089322756',
    name: 'Подарок',
    category: 'gift',
    price: 15,
    desc: 'Эксклюзивный коллекционный подарок Telegram Originals',
    img: 'https://cdn.changes.tg/gifts/originals/5170233102089322756/Original.png',
    tgs: 'https://cdn.changes.tg/gifts/originals/5170233102089322756/Original.tgs',
    jsonUrl: 'https://cdn.changes.tg/gifts/originals/5170233102089322756/Original.json',
  },
  {
    id: 'original_gift_5168103777563050263',
    name: 'Подарок',
    category: 'gift',
    price: 25,
    desc: 'Эксклюзивный коллекционный подарок Telegram Originals',
    img: 'https://cdn.changes.tg/gifts/originals/5168103777563050263/Original.png',
    tgs: 'https://cdn.changes.tg/gifts/originals/5168103777563050263/Original.tgs',
    jsonUrl: 'https://cdn.changes.tg/gifts/originals/5168103777563050263/Original.json',
  },
];

const ARRAY_COLLECTIONS = [
  'users',
  'posts',
  'comments',
  'publics',
  'notifications',
  'directMessages',
  'shop_items',
  'auditLogs',
  'reports',
  'sessions',
];

function emptyDocument() {
  const doc = {};
  for (const key of ARRAY_COLLECTIONS) doc[key] = [];
  doc.shop_items = JSON.parse(JSON.stringify(DEFAULT_SHOP_ITEMS));
  doc.feedConfig = defaultFeedConfig();
  return doc;
}

function defaultFeedConfig() {
  return {
    timeDecayWeight: 1.0,
    likeWeight: 2.0,
    commentWeight: 3.0,
    randomFactor: 0.5,
    spamPenalty: 5.0,
  };
}

/**
 * Brings a freshly-loaded document up to the shape the rest of the code
 * expects. Runs on load and is idempotent.
 */
function normalise(doc) {
  if (!doc || typeof doc !== 'object') return emptyDocument();

  for (const key of ARRAY_COLLECTIONS) {
    if (!Array.isArray(doc[key])) doc[key] = [];
  }

  if (!doc.feedConfig || typeof doc.feedConfig !== 'object') {
    doc.feedConfig = defaultFeedConfig();
  } else {
    doc.feedConfig = { ...defaultFeedConfig(), ...doc.feedConfig };
  }

  // Administrator rights are granted by immutable id only. Granting them by
  // handle meant that deleting an administrator released a name which, once
  // re-registered by anybody, carried the privileges with it.
  const adminIds = config.admin.ids.map(String);

  for (const u of doc.users) {
    if (!Array.isArray(u.following)) u.following = [];
    if (!Array.isArray(u.followers)) u.followers = [];

    if (adminIds.includes(String(u.id == null ? '' : u.id))) {
      u.isAdmin = true;
    }
  }

  for (const p of doc.posts) {
    if (!Array.isArray(p.likes)) p.likes = [];
  }

  if (doc.shop_items.length === 0) {
    doc.shop_items = JSON.parse(JSON.stringify(DEFAULT_SHOP_ITEMS));
  }

  return doc;
}

function readJsonFile(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const raw = fs.readFileSync(file, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
    return null;
  } catch (e) {
    log.warn(`db: cannot read ${path.basename(file)}: ${e.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let doc = null;
let dirty = false;
let flushTimer = null;
let writing = false;
let lastFlushAt = 0;
const stats = { loads: 0, flushes: 0, skipped: 0, errors: 0 };

/**
 * Loads the document from disk, preferring the primary file and falling back to
 * the backup and then the rotating snapshots. Only a document that still has
 * users is accepted, so a truncated write can never silently wipe the store.
 */
function load({ force = false } = {}) {
  if (doc && !force) return doc;

  const candidates = [DB_FILE, BAK_FILE];
  for (let i = 1; i <= config.db.snapshotCount; i += 1) {
    candidates.push(`${DB_FILE}.${i}`);
  }

  for (const file of candidates) {
    const parsed = readJsonFile(file);
    if (parsed && Array.isArray(parsed.users) && parsed.users.length > 0) {
      doc = normalise(parsed);
      stats.loads += 1;
      if (file !== DB_FILE) {
        log.warn(`db: recovered from ${path.basename(file)}`);
        markDirty();
      }
      return doc;
    }
  }

  // Nothing usable on disk. Start from an empty document but do not clobber an
  // existing file — a save is only performed once real data arrives.
  doc = emptyDocument();
  stats.loads += 1;
  if (!fs.existsSync(DB_FILE)) {
    writeNow();
  } else {
    log.warn('db: existing file held no users; keeping it untouched');
  }
  return doc;
}

/** Returns the live in-memory document. Mutate it, then call `save()`. */
function get() {
  return doc || load();
}

function markDirty() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    writeNow();
  }, config.db.flushIntervalMs);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

/**
 * Marks the document as needing a disk write.
 *
 * Accepts an optional document for call-site compatibility with the old
 * `saveDb(db)` signature; passing a different object replaces the cache.
 */
function save(next) {
  if (next && next !== doc) {
    if (!next.users || !Array.isArray(next.users) || next.users.length === 0) {
      log.error('db: refusing to adopt a document without users');
      stats.skipped += 1;
      return false;
    }
    doc = normalise(next);
  }
  markDirty();
  return true;
}

function rotateSnapshots() {
  const keep = config.db.snapshotCount;
  if (keep <= 0) return;

  // database.json.2 -> .3, .1 -> .2 ...
  for (let i = keep - 1; i >= 1; i -= 1) {
    const from = `${DB_FILE}.${i}`;
    const to = `${DB_FILE}.${i + 1}`;
    if (fs.existsSync(from)) {
      try {
        fs.renameSync(from, to);
      } catch (e) { /* best effort */ }
    }
  }
  if (fs.existsSync(BAK_FILE)) {
    try {
      fs.copyFileSync(BAK_FILE, `${DB_FILE}.1`);
    } catch (e) { /* best effort */ }
  }
}

/** Writes the document to disk immediately (atomic rename + snapshots). */
function writeNow() {
  if (!doc) return false;
  if (writing) {
    markDirty();
    return false;
  }

  if (!Array.isArray(doc.users) || doc.users.length === 0) {
    log.error('db: refusing to persist a document with no users');
    stats.skipped += 1;
    dirty = false;
    return false;
  }

  writing = true;
  try {
    const json = JSON.stringify(doc);
    fs.writeFileSync(TMP_FILE, json, 'utf-8');
    rotateSnapshots();
    fs.renameSync(TMP_FILE, DB_FILE);
    fs.writeFileSync(BAK_FILE, json, 'utf-8');
    dirty = false;
    lastFlushAt = Date.now();
    stats.flushes += 1;
    return true;
  } catch (e) {
    stats.errors += 1;
    log.error(`db: write failed: ${e.message}`);
    try {
      if (fs.existsSync(TMP_FILE)) fs.unlinkSync(TMP_FILE);
    } catch (e2) { /* ignore */ }
    return false;
  } finally {
    writing = false;
  }
}

/** Flushes pending changes; call before exiting. */
function flush() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (dirty) return writeNow();
  return true;
}

function isDirty() {
  return dirty;
}

function getStats() {
  return {
    ...stats,
    dirty,
    lastFlushAt,
    users: doc ? doc.users.length : 0,
    posts: doc ? doc.posts.length : 0,
    publics: doc ? doc.publics.length : 0,
    directMessages: doc ? doc.directMessages.length : 0,
    sessions: doc ? doc.sessions.length : 0,
  };
}

/** Test helper: drops the cache so the next `get()` re-reads from disk. */
function resetCache() {
  flush();
  doc = null;
}

module.exports = {
  DB_FILE,
  DEFAULT_SHOP_ITEMS,
  defaultFeedConfig,
  load,
  get,
  save,
  flush,
  writeNow,
  isDirty,
  getStats,
  resetCache,
  normalise,
};
