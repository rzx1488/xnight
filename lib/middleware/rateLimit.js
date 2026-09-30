'use strict';

/**
 * In-memory sliding-window rate limiter, keyed by client IP.
 *
 * Sufficient for a single-process deployment. Behind a reverse proxy the app
 * must run with `trust proxy` enabled so `req.ip` reflects X-Forwarded-For.
 */

const config = require('../config');
const log = require('../log');

const buckets = new Map(); // `${name}:${ip}` -> number[] (timestamps)
let lastSweep = Date.now();

function sweep(maxWindowMs) {
  const now = Date.now();
  if (now - lastSweep < 60 * 1000) return;
  lastSweep = now;

  for (const [key, hits] of buckets) {
    const cutoff = now - maxWindowMs;
    const kept = hits.filter((t) => t > cutoff);
    if (kept.length === 0) buckets.delete(key);
    else buckets.set(key, kept);
  }
}

function clientIp(req) {
  return req.ip
    || (req.connection && req.connection.remoteAddress)
    || 'unknown';
}

/**
 * @param {string} name   bucket name, also used in the log line
 * @param {{windowMs:number,max:number}} options
 */
function limit(name, options) {
  const windowMs = options.windowMs;
  const max = options.max;

  return (req, res, next) => {
    if (!config.rateLimit.enabled) return next();

    sweep(windowMs);

    const key = `${name}:${clientIp(req)}`;
    const now = Date.now();
    const cutoff = now - windowMs;

    const hits = (buckets.get(key) || []).filter((t) => t > cutoff);

    if (hits.length >= max) {
      const retryAfter = Math.ceil((hits[0] + windowMs - now) / 1000);
      res.set('Retry-After', String(Math.max(retryAfter, 1)));
      log.warn(`ratelimit: ${key} exceeded (${hits.length}/${max})`);
      return res.status(429).json({
        error: `Слишком много запросов. Повторите через ${Math.max(retryAfter, 1)} сек`,
        code: 'rate_limited',
        retryAfter: Math.max(retryAfter, 1),
      });
    }

    hits.push(now);
    buckets.set(key, hits);
    return next();
  };
}

/** Clears all buckets (used by tests). */
function reset() {
  buckets.clear();
}

module.exports = {
  limit,
  reset,
  login: () => limit('login', config.rateLimit.login),
  register: () => limit('register', config.rateLimit.register),
  email: () => limit('email', config.rateLimit.email),
  write: () => limit('write', config.rateLimit.write),
};
