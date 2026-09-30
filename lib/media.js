'use strict';

/**
 * Public media externalisation.
 *
 * Older builds stored avatars, banners and post media as data: URIs inside the
 * JSON database. That makes every /api/db response and every database flush
 * carry the same binary bytes over and over. Public media is now written once
 * under /uploads/public using a content hash and only the URL is stored in DB.
 *
 * Direct-message attachments are intentionally NOT handled here: they are
 * private and must not be exposed through the public static directory.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const config = require('./config');
const log = require('./log');

const PUBLIC_UPLOADS_DIR = path.join(config.root, 'uploads', 'public');

const MIME_EXT = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['image/avif', '.avif'],
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['audio/mpeg', '.mp3'],
  ['audio/mp3', '.mp3'],
  ['audio/ogg', '.ogg'],
  ['audio/wav', '.wav'],
]);

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function parseDataUri(value) {
  if (typeof value !== 'string' || !value.startsWith('data:')) return null;
  const comma = value.indexOf(',');
  if (comma < 0) return null;

  const header = value.slice(5, comma);
  const body = value.slice(comma + 1);
  const parts = header.split(';');
  const mime = String(parts[0] || '').trim().toLowerCase();
  const isBase64 = parts.some((part) => part.toLowerCase() === 'base64');
  const ext = MIME_EXT.get(mime);
  if (!ext || !isBase64) return null;

  try {
    const buffer = Buffer.from(body, 'base64');
    if (!buffer.length) return null;
    return { mime, ext, buffer };
  } catch (e) {
    return null;
  }
}

function publicUrlFor(hash, ext) {
  return `/uploads/public/${hash.slice(0, 2)}/${hash}${ext}`;
}

/**
 * Writes a public data URI once and returns its stable content-addressed URL.
 * Non-data URLs and unsupported data URIs pass through untouched.
 */
function externalizeDataUri(value) {
  const parsed = parseDataUri(value);
  if (!parsed) return value;

  const hash = crypto.createHash('sha256').update(parsed.buffer).digest('hex');
  const dir = path.join(PUBLIC_UPLOADS_DIR, hash.slice(0, 2));
  const file = path.join(dir, `${hash}${parsed.ext}`);

  try {
    ensureDir(dir);
    if (!fs.existsSync(file)) {
      // Exclusive create prevents a racing request from truncating an existing
      // content-addressed file. If another request wins, the target is already
      // valid and can be used.
      try {
        fs.writeFileSync(file, parsed.buffer, { flag: 'wx' });
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    return publicUrlFor(hash, parsed.ext);
  } catch (e) {
    log.warn(`media: could not externalize data URI: ${e.message}`);
    return value;
  }
}

/** Recursively externalises supported public data URIs in JSON-like data. */
function externalizePublicDeep(value, depth = 0) {
  if (depth > 12) return value;
  if (typeof value === 'string') return externalizeDataUri(value);
  if (Array.isArray(value)) return value.map((item) => externalizePublicDeep(item, depth + 1));
  if (!value || typeof value !== 'object') return value;

  const out = {};
  for (const [key, child] of Object.entries(value)) {
    out[key] = externalizePublicDeep(child, depth + 1);
  }
  return out;
}

module.exports = {
  PUBLIC_UPLOADS_DIR,
  parseDataUri,
  externalizeDataUri,
  externalizePublicDeep,
};
