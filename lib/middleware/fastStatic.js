'use strict';

/**
 * Faster delivery without extra dependencies.
 *
 *  - Text assets (html, js, css, json, svg…) are compressed once with brotli
 *    and gzip, kept in memory until the file changes, and served with an ETag:
 *    a repeat visit gets `304 Not Modified` instead of the whole file. The app
 *    shell alone is ~1.5 MB raw and ~250 KB brotli.
 *  - Images, fonts and stickers get a one-day cache with revalidation.
 *  - JSON from the API is gzip-compressed on the fly when it is worth it.
 *
 * Everything still revalidates (`no-cache`), so a deploy is picked up on the
 * next load — nothing is served stale.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TEXT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const LONG_CACHE_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.tgs', '.lottie',
  '.mp3', '.mp4', '.webm', '.ogg', '.wav',
]);

const cache = new Map(); // absolute path -> { key, etag, raw, br, gz, type }
const MAX_CACHED_BYTES = 8 * 1024 * 1024;

function pickEncoding(req) {
  const accept = String(req.headers['accept-encoding'] || '');
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return null;
}

function load(file, stat) {
  const key = `${stat.size}-${stat.mtimeMs}`;
  const hit = cache.get(file);
  if (hit && hit.key === key) return hit;
  const raw = fs.readFileSync(file);
  const entry = {
    key,
    etag: `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
    raw,
    type: TEXT_TYPES[path.extname(file).toLowerCase()],
    br: null,
    gz: null,
  };
  if (raw.length <= MAX_CACHED_BYTES) cache.set(file, entry);
  return entry;
}

function compressed(entry, enc) {
  if (entry.raw.length < 1024 || !enc) return null;
  if (enc === 'br') {
    if (!entry.br) {
      entry.br = zlib.brotliCompressSync(entry.raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: entry.raw.length,
        },
      });
    }
    return entry.br;
  }
  if (!entry.gz) entry.gz = zlib.gzipSync(entry.raw, { level: 9 });
  return entry.gz;
}

/** Sends one text file compressed, with ETag / 304. Returns false if not a text file. */
function sendText(req, res, file) {
  const ext = path.extname(file).toLowerCase();
  if (!TEXT_TYPES[ext]) return false;
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (e) {
    return false;
  }
  if (!stat.isFile()) return false;
  const entry = load(file, stat);

  res.removeHeader('Pragma');
  res.removeHeader('Expires');
  res.set('Cache-Control', 'no-cache');
  res.set('ETag', entry.etag);
  res.set('Vary', 'Accept-Encoding');
  res.set('Content-Type', entry.type);
  if (req.headers['if-none-match'] === entry.etag) {
    res.status(304).end();
    return true;
  }
  const enc = pickEncoding(req);
  const body = compressed(entry, enc);
  if (body) res.set('Content-Encoding', enc);
  res.set('Content-Length', String((body || entry.raw).length));
  if (req.method === 'HEAD') res.end();
  else res.end(body || entry.raw);
  return true;
}

/**
 * Static middleware for the project root, used after staticGuard. Text files
 * go through sendText; binary assets fall through to express.static with a
 * cache header set here.
 */
function staticFiles(root) {
  const base = path.resolve(root);
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel;
    try {
      rel = decodeURIComponent(req.path);
    } catch (e) {
      return next();
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(base, `.${rel}`);
    if (file !== base && !file.startsWith(base + path.sep)) return next();
    const ext = path.extname(file).toLowerCase();
    if (TEXT_TYPES[ext]) {
      if (sendText(req, res, file)) return undefined;
      return next();
    }
    if (LONG_CACHE_EXT.has(ext)) {
      res.removeHeader('Pragma');
      res.removeHeader('Expires');
      res.set('Cache-Control', 'public, max-age=86400, must-revalidate');
    }
    return next();
  };
}

/** gzip for API JSON bodies above ~1.5 KB. */
function compressJson() {
  return (req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      const enc = pickEncoding(req);
      if (!enc || res.headersSent) return json(body);
      let text;
      try {
        text = JSON.stringify(body);
      } catch (e) {
        return json(body);
      }
      if (text === undefined || text.length < 1500) return json(body);
      const buf = zlib.gzipSync(Buffer.from(text), { level: 5 });
      res.set('Content-Type', 'application/json; charset=utf-8');
      res.set('Content-Encoding', 'gzip');
      res.set('Vary', 'Accept-Encoding');
      res.set('Content-Length', String(buf.length));
      return res.end(buf);
    };
    next();
  };
}

module.exports = { staticFiles, sendText, compressJson };
