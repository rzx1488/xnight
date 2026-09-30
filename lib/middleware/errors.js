'use strict';

/** Small helpers for consistent JSON errors and async route wrapping. */

const log = require('../log');

/** Wraps an async handler so a rejected promise becomes a 500 instead of a crash. */
function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function badRequest(res, error, extra = {}) {
  return res.status(400).json({ error, ...extra });
}

function notFound(res, error = 'Не найдено') {
  return res.status(404).json({ error });
}

function forbidden(res, error = 'Доступ запрещён') {
  return res.status(403).json({ error, code: 'forbidden' });
}

/** Terminal error handler. Registered last in server.js. */
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  // Body parser failures (malformed JSON, payload too large).
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Слишком большой запрос', code: 'payload_too_large' });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'Некорректный JSON', code: 'bad_json' });
  }

  log.error(`unhandled error on ${req.method} ${req.path}: ${err && err.stack ? err.stack : err}`);
  return res.status(500).json({ error: 'Внутренняя ошибка сервера', code: 'internal_error' });
}

module.exports = {
  asyncRoute, badRequest, notFound, forbidden, errorHandler,
};
