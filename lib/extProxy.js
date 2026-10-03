'use strict';

/**
 * Third-party assets through our own domain.
 *
 * On mobile networks in Russia and the CIS, cdn.changes.tg (gift art and
 * animations), Google Fonts and the QR service are often unreachable without
 * a VPN, while xnight.online is. Every such URL in what we serve is rewritten
 * to /ext/<name>/..., and this module fetches the original once, keeps it on
 * disk and serves it from there with a long cache.
 *
 *   rewrite(text)   — swaps the known origins for /ext/<name> in a string;
 *   router()        — GET /ext/:name/* proxy with a disk cache.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');

const config = require('./config');
const log = require('./log');

const UPSTREAMS = {
  cdn: 'https://cdn.changes.tg',
  gapi: 'https://api.changes.tg',
  gfonts: 'https://fonts.googleapis.com',
  gstatic: 'https://fonts.gstatic.com',
  qr: 'https://api.qrserver.com',
};
const MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 15000;
// Responses that change (font CSS varies by browser, gift lists update).
const SHORT_TTL = { gfonts: 24 * 3600 * 1000, gapi: 6 * 3600 * 1000 };
// Every QR code is unique (it encodes a link): pass through, keep nothing.
const NO_DISK = new Set(['qr']);

// Next to the database (data/ on the server), outside anything served as static.
const CACHE_DIR = process.env.EXT_CACHE_DIR || path.join(path.dirname(config.db.file), 'ext-cache');

const ORIGIN_RE = new RegExp(
  Object.entries(UPSTREAMS).map(([, origin]) => origin.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|'),
  'g',
);
const NAME_BY_ORIGIN = Object.fromEntries(Object.entries(UPSTREAMS).map(([name, origin]) => [origin, name]));

/** Replaces every known third-party origin with our /ext path. */
function rewrite(text) {
  if (typeof text !== 'string' || text.indexOf('https://') === -1) return text;
  return text.replace(ORIGIN_RE, (origin) => `/ext/${NAME_BY_ORIGIN[origin]}`);
}

const pending = new Map(); // cache key -> Promise, so one upstream fetch per file

function cachePaths(key) {
  const dir = path.join(CACHE_DIR, key.slice(0, 2));
  return { dir, body: path.join(dir, key), meta: path.join(dir, `${key}.json`) };
}

async function fetchUpstream(name, rest, query, ua) {
  const url = `${UPSTREAMS[name]}/${rest}${query}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      // Google serves woff2 CSS only to browsers it recognises.
      headers: { 'User-Agent': ua || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36' },
    });
    if (!res.ok) return { status: res.status };
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_BYTES) return { status: 413 };
    let buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) return { status: 413 };
    const type = res.headers.get('content-type') || 'application/octet-stream';
    // Font CSS points at fonts.gstatic.com; JSON lists point at the CDN.
    if (/^(text\/|application\/(json|javascript))/.test(type)) buf = Buffer.from(rewrite(buf.toString('utf8')));
    return { status: 200, type, buf };
  } finally {
    clearTimeout(timer);
  }
}

function router() {
  const r = express.Router();
  r.get(/^\/([a-z]+)\/(.+)$/, async (req, res) => {
    const name = req.params[0];
    // Work with the raw, still-encoded path so filenames with spaces or other
    // characters (e.g. "B-Day Candle.png" -> %20) survive. Express would decode
    // req.params and a space would then fail validation.
    const afterExt = req.originalUrl.replace(/^\/ext\//, '');
    const firstSlash = afterExt.indexOf('/');
    const remainder = firstSlash === -1 ? '' : afterExt.slice(firstSlash + 1);
    const qIndex = remainder.indexOf('?');
    const query = qIndex === -1 ? '' : remainder.slice(qIndex);
    const rest = qIndex === -1 ? remainder : remainder.slice(0, qIndex);
    let decoded = rest;
    try { decoded = decodeURIComponent(rest); } catch (e) { /* keep raw */ }
    if (!UPSTREAMS[name] || !rest || decoded.includes('..') || !/^[\w\-./%@+~:,=()!*']+$/.test(rest)) return res.status(404).end();
    // Font CSS differs per browser family; everything else is the same for all.
    const uaKey = name === 'gfonts' ? (/iPhone|iPad|Safari\/(?!.*Chrome)/.test(req.get('user-agent') || '') ? 'safari' : 'other') : '';
    const key = crypto.createHash('sha1').update(`${name}/${rest}${query}|${uaKey}`).digest('hex');
    const p = cachePaths(key);
    const ttl = SHORT_TTL[name];

    const send = (meta, body) => {
      res.set('Content-Type', meta.type);
      res.set('Cache-Control', ttl ? `public, max-age=${Math.floor(ttl / 1000)}` : 'public, max-age=31536000, immutable');
      res.set('Access-Control-Allow-Origin', '*');
      res.removeHeader('Pragma');
      res.removeHeader('Expires');
      return res.end(body);
    };

    try {
      const meta = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
      if (!ttl || Date.now() - meta.at < ttl) return send(meta, fs.readFileSync(p.body));
    } catch (e) { /* not cached yet */ }

    try {
      let job = pending.get(key);
      if (!job) {
        job = fetchUpstream(name, rest, query, req.get('user-agent')).finally(() => pending.delete(key));
        pending.set(key, job);
      }
      const got = await job;
      if (got.status !== 200) return res.status(got.status === 413 ? 413 : 502).end();
      const meta = { type: got.type, at: Date.now() };
      if (!NO_DISK.has(name)) {
        fs.mkdirSync(p.dir, { recursive: true });
        fs.writeFileSync(p.body, got.buf);
        fs.writeFileSync(p.meta, JSON.stringify(meta));
      }
      return send(meta, got.buf);
    } catch (e) {
      log.warn(`ext proxy ${name}/${rest}: ${e.message}`);
      // A stale copy beats nothing when the upstream is down.
      try {
        const meta = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
        return send(meta, fs.readFileSync(p.body));
      } catch (_) {
        return res.status(504).end();
      }
    }
  });
  return r;
}

module.exports = { rewrite, router, UPSTREAMS };
