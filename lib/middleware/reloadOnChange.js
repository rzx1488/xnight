'use strict';

/**
 * After a successful admin change to site-wide settings (casino open/closed,
 * prices, cases, plans…), tell every open page to reload.
 *
 *   router.use(reloadOnChange(['/settings', '/cases'], 'casino'))
 */
const ws = require('../websocket');

module.exports = function reloadOnChange(paths, reason) {
  const watched = new Set(paths);
  return (req, res, next) => {
    if (req.method === 'POST' && watched.has(req.path)) {
      res.on('finish', () => {
        if (res.statusCode < 400) ws.forceReload(reason, req.user && req.user.login);
      });
    }
    next();
  };
};
