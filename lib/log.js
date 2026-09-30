'use strict';

/** Tiny levelled logger with ISO timestamps. No dependencies. */

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

function currentLevel() {
  // Read lazily so lib/config.js can require this module without a cycle.
  const name = (process.env.LOG_LEVEL || 'info').toLowerCase();
  return LEVELS[name] === undefined ? LEVELS.info : LEVELS[name];
}

function stamp() {
  return new Date().toISOString();
}

function emit(level, stream, args) {
  if (LEVELS[level] > currentLevel()) return;
  const prefix = `${stamp()} [${level.toUpperCase()}]`;
  stream(prefix, ...args);
}

module.exports = {
  error: (...args) => emit('error', console.error, args),
  warn: (...args) => emit('warn', console.warn, args),
  info: (...args) => emit('info', console.log, args),
  debug: (...args) => emit('debug', console.log, args),
};
