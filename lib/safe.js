'use strict';

/**
 * Input cleaning shared by every route that stores user-supplied data.
 *
 * The front-end builds HTML with template strings, so a stored value that
 * breaks out of an attribute (`"`, `<`, `>`) becomes script for every viewer.
 * Media fields therefore only keep URLs of a known shape, and free text is
 * length-limited.
 */

const media = require('./media');

const MEDIA_DATA_RE = /^data:(image|video|audio)\/[a-z0-9.+-]{1,40};base64,[A-Za-z0-9+/=]+$/i;
const LOCAL_PATH_RE = /^\/(?!\/)[A-Za-z0-9._~\-/%?=&+]{0,500}$/;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const BARE_FILE_RE = /^[A-Za-z0-9._-]{1,120}\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|mp3|ogg)$/i;

/**
 * A media URL safe to put into `src="…"` / `url("…")`, or '' when it is not.
 *   - data: URIs of public media are written to /uploads/public first;
 *   - `allowData` keeps other media data: URIs (private DM attachments);
 *   - site paths (/uploads/…, /coin.png) and http(s) URLs are allowed.
 */
function mediaUrl(value, { allowData = false, externalize = true } = {}) {
  if (value == null || value === '') return '';
  let v = String(value).trim();
  if (externalize && v.startsWith('data:')) v = media.externalizeDataUri(v);
  if (v.startsWith('data:')) return allowData && MEDIA_DATA_RE.test(v.replace(/\s+/g, '')) ? v.replace(/\s+/g, '') : '';
  if (LOCAL_PATH_RE.test(v) || BARE_FILE_RE.test(v)) return v;
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      // href percent-encodes quotes and angle brackets.
      const href = u.href.replace(/'/g, '%27').replace(/`/g, '%60');
      return /["<>\\\s]/.test(href) ? '' : href.slice(0, 2000);
    } catch (e) {
      return '';
    }
  }
  return '';
}

/** Like mediaUrl, but keeps null for "no media" (fields the client checks with `||`). */
function mediaOrNull(value, opts) {
  const v = mediaUrl(value, opts);
  return v || null;
}

function text(value, max) {
  if (value == null) return '';
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max);
}

function hex(value, fallback = null) {
  const v = String(value || '').trim();
  return HEX_RE.test(v) ? v.toLowerCase() : fallback;
}

/** A CSS background made of colours and gradients only — no url(), quotes or ;. */
function cssBackground(value, fallback = null) {
  const v = String(value || '').trim();
  if (!v || v.length > 300) return fallback;
  if (!/^[#a-z0-9(),.%\s-]+$/i.test(v)) return fallback;
  if (/url|expression|javascript/i.test(v)) return fallback;
  return v;
}

/** An opaque id used in onclick="…('id')" handlers: letters, digits, _ - . : only. */
function id(value, fallback) {
  const v = String(value == null ? '' : value).trim();
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(v) ? v : fallback;
}

module.exports = { mediaUrl, mediaOrNull, text, hex, cssBackground, id };
