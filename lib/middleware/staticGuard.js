'use strict';

/**
 * Static-file guard.
 *
 * The application is served straight out of the project directory, which also
 * holds the database, the server source and the `.env` file. Both the previous
 * Python server and a plain `express.static` mount therefore exposed all of it
 * over HTTP — `GET /database.json` returned every password hash, e-mail address
 * and TOTP secret in the system.
 *
 * This middleware runs before the static handler and answers 404 for anything
 * that is not a front-end asset.
 */

const path = require('path');
const log = require('../log');

// Exact paths that must never be served, regardless of extension.
const DENIED_FILES = new Set([
  'database.json',
  'database.json.bak',
  'database.json.tmp',
  'package.json',
  'package-lock.json',
  'server.js',
  'server.py',
  '.env',
  '.env.example',
  '.env.local',
  '.gitignore',
  'larpspace.service',
  'readme.md',
  'deploy.md',
]);

// Any path segment equal to one of these blocks the request.
const DENIED_DIRS = new Set([
  'lib',
  'routes',
  'node_modules',
  '.git',
  'tests',
  'test',
  'scripts',
  'deploy',
  'tools',
  'data',
]);

// Extensions that are safe to serve from the project root.
const ALLOWED_EXTENSIONS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.map',
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico', '.avif',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.webm', '.ogg', '.wav',
  '.json', '.tgs', '.lottie', '.txt', '.webmanifest', '.xml',
]);

// Front-end scripts that live in the project root. Everything else with a .js
// extension there is server code and must stay unreachable.
const ALLOWED_ROOT_SCRIPTS = new Set([
  'app.js',
  'auth-client.js',
  'larp-ui.js',
  'larp-gifts.js',
  'aeternal-vps-sync.js',
  'profile-v33-dynamics.js',
  'profile-v32-social.js',
  'profile-v27-layout.js',
  'profile-v26-surface.js',
  'profile-v24.js',
  'profile-v21-ui.js',
  'profile-v11.js',
  'casino.js',
  'casino-admin.js',
  'casino-common.js',
  'anon-numbers.js',
  'premium.js',
  'soundlarp.js',
]);

// `.json` needs care: manifest.json and the Lottie sticker payloads must be
// served, but database.json holds every password hash in the system. Rather
// than an allow-list of asset names (which silently breaks whenever a sticker
// is added), sensitive names are enumerated below and everything else passes.
const SENSITIVE_NAME_PATTERN = /(database|secret|credential|password|token|private|backup|dump|\.env)/i;

function isDeniedDatabaseSnapshot(name) {
  // database.json.1, database.json.2, ...
  return /^database\.json(\.\d+)?$/.test(name) || /^database\.json\.(bak|tmp)$/.test(name);
}

function guard(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  let decoded;
  try {
    decoded = decodeURIComponent(req.path);
  } catch (e) {
    return res.status(400).json({ error: 'Некорректный путь', code: 'bad_path' });
  }

  // Reject traversal attempts outright.
  if (decoded.includes('\0') || decoded.includes('..')) {
    log.warn(`static: rejected traversal attempt ${JSON.stringify(decoded)} from ${req.ip}`);
    return res.status(404).end();
  }

  const normalised = decoded.replace(/\\/g, '/');
  const segments = normalised.split('/').filter(Boolean);

  if (segments.length === 0) return next(); // "/" -> index.html

  const lowerSegments = segments.map((s) => s.toLowerCase());

  for (const segment of lowerSegments) {
    if (DENIED_DIRS.has(segment)) {
      return res.status(404).end();
    }
    // Any dotfile or dot-directory.
    if (segment.startsWith('.')) {
      return res.status(404).end();
    }
  }

  const fileName = lowerSegments[lowerSegments.length - 1];

  if (DENIED_FILES.has(fileName) || isDeniedDatabaseSnapshot(fileName)) {
    log.warn(`static: blocked ${normalised} from ${req.ip}`);
    return res.status(404).end();
  }

  const ext = path.extname(fileName);

  // Extension-less paths are SPA routes; the fallback handler deals with them.
  if (!ext) return next();

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return res.status(404).end();
  }

  if (ext === '.json' && SENSITIVE_NAME_PATTERN.test(fileName)) {
    log.warn(`static: blocked json ${normalised} from ${req.ip}`);
    return res.status(404).end();
  }

  // Source files are only served from the project root when explicitly allowed.
  if (ext === '.js' && segments.length === 1) {
    if (!ALLOWED_ROOT_SCRIPTS.has(fileName)) {
      log.warn(`static: blocked script ${normalised} from ${req.ip}`);
      return res.status(404).end();
    }
  }

  return next();
}

module.exports = {
  guard,
  DENIED_FILES,
  DENIED_DIRS,
  ALLOWED_EXTENSIONS,
  ALLOWED_ROOT_SCRIPTS,
  SENSITIVE_NAME_PATTERN,
};
