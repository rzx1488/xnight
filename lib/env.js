'use strict';

/**
 * Minimal .env loader — avoids adding the `dotenv` dependency.
 *
 * Must be required before lib/config.js. Existing environment variables always
 * win, so `PORT=9000 npm start` overrides the file.
 */

const fs = require('fs');
const path = require('path');

function parseLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  const eq = trimmed.indexOf('=');
  if (eq === -1) return null;

  const key = trimmed.slice(0, eq).trim();
  if (!key) return null;

  let value = trimmed.slice(eq + 1).trim();

  // Strip matching surrounding quotes and unescape \n inside double quotes.
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2)
    || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    const quote = value[0];
    value = value.slice(1, -1);
    if (quote === '"') value = value.replace(/\\n/g, '\n');
  }

  return [key, value];
}

function load(envPath) {
  const target = envPath || path.join(__dirname, '..', '.env');
  if (!fs.existsSync(target)) return {};

  let raw;
  try {
    raw = fs.readFileSync(target, 'utf-8');
  } catch (e) {
    return {};
  }

  const loaded = {};
  for (const line of raw.split(/\r?\n/)) {
    const pair = parseLine(line);
    if (!pair) continue;
    const [key, value] = pair;
    loaded[key] = value;
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
  return loaded;
}

module.exports = { load, parseLine };
