'use strict';

/**
 * One-time migration for historical public data: URIs.
 *
 * Dry-run (default):
 *   node tools/migrate_public_media.js
 *
 * Apply:
 *   node tools/migrate_public_media.js --apply
 *
 * It deliberately skips directMessages because those attachments are private.
 * Everything else in the public/social/profile document is content-addressed
 * into uploads/public and replaced with /uploads/public/... URLs.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DB_FILE = process.env.DB_FILE || path.join(ROOT, 'database.json');
const UPLOADS = path.join(ROOT, 'uploads', 'public');
const APPLY = process.argv.includes('--apply');

const MIME_EXT = new Map([
  ['image/png', '.png'], ['image/jpeg', '.jpg'], ['image/jpg', '.jpg'],
  ['image/webp', '.webp'], ['image/gif', '.gif'], ['image/avif', '.avif'],
['video/mp4', '.mp4'], ['video/webm', '.webm'],
  ['audio/mpeg', '.mp3'], ['audio/mp3', '.mp3'], ['audio/ogg', '.ogg'], ['audio/wav', '.wav'],
]);

function parseDataUri(value) {
  if (typeof value !== 'string' || !value.startsWith('data:')) return null;
  const comma = value.indexOf(',');
  if (comma < 0) return null;
  const header = value.slice(5, comma);
  const parts = header.split(';');
  const mime = String(parts[0] || '').trim().toLowerCase();
  if (!parts.some((part) => part.toLowerCase() === 'base64')) return null;
  const ext = MIME_EXT.get(mime);
  if (!ext) return null;
  try {
    const buffer = Buffer.from(value.slice(comma + 1), 'base64');
    if (!buffer.length) return null;
    return { ext, buffer };
  } catch (e) {
    return null;
  }
}

function atomicWriteJson(file, value) {
  const tmp = `${file}.media-migrate.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
  fs.renameSync(tmp, file);
}

if (!fs.existsSync(DB_FILE)) {
  console.error(`Database not found: ${DB_FILE}`);
  process.exit(2);
}

const beforeBytes = fs.statSync(DB_FILE).size;
const doc = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
let converted = 0;
let sourceBytes = 0;
let binaryBytes = 0;
const hashes = new Map();

function convert(value, pathParts) {
  if (typeof value === 'string') {
    const parsed = parseDataUri(value);
    if (!parsed) return value;

    converted += 1;
    sourceBytes += Buffer.byteLength(value, 'utf8');
    binaryBytes += parsed.buffer.length;
    const hash = crypto.createHash('sha256').update(parsed.buffer).digest('hex');
    const rel = `${hash.slice(0, 2)}/${hash}${parsed.ext}`;
    hashes.set(rel, parsed.buffer);
    return `/uploads/public/${rel}`;
  }

  if (Array.isArray(value)) return value.map((item, i) => convert(item, pathParts.concat(String(i))));
  if (!value || typeof value !== 'object') return value;

  const out = {};
  for (const [key, child] of Object.entries(value)) {
    // Private DMs stay in the authenticated message API. Do not expose their
    // attachments through a public static path.
    if (pathParts.length === 0 && key === 'directMessages') {
      out[key] = child;
    } else {
      out[key] = convert(child, pathParts.concat(key));
    }
  }
  return out;
}

const migrated = convert(doc, []);
const afterJson = JSON.stringify(migrated);
const afterBytes = Buffer.byteLength(afterJson, 'utf8');

console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY RUN'}`);
console.log(`Database: ${DB_FILE}`);
console.log(`Data URIs to replace: ${converted}`);
console.log(`Unique public files: ${hashes.size}`);
console.log(`Embedded source bytes removed: ${sourceBytes}`);
console.log(`Decoded public media bytes: ${binaryBytes}`);
console.log(`DB size before: ${beforeBytes}`);
console.log(`Estimated DB size after: ${afterBytes}`);
console.log(`Estimated reduction: ${beforeBytes - afterBytes}`);

if (!APPLY) {
  console.log('No files changed. Re-run with --apply after taking a VPS backup.');
  process.exit(0);
}

fs.mkdirSync(UPLOADS, { recursive: true });
for (const [rel, buffer] of hashes) {
  const target = path.join(UPLOADS, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!fs.existsSync(target)) fs.writeFileSync(target, buffer, { flag: 'wx' });
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = `${DB_FILE}.pre-media-${stamp}.bak`;
fs.copyFileSync(DB_FILE, backup);
atomicWriteJson(DB_FILE, migrated);

console.log(`Backup: ${backup}`);
console.log(`Migration complete. New DB bytes: ${fs.statSync(DB_FILE).size}`);
