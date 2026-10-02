'use strict';
// Third-party asset URLs are rewritten to /ext (lib/extProxy.js).
const assert = require('assert');
const { rewrite } = require('../lib/extProxy');

assert.strictEqual(
  rewrite('src="https://cdn.changes.tg/gifts/originals/1/Original.png"'),
  'src="/ext/cdn/gifts/originals/1/Original.png"',
);
assert.strictEqual(rewrite("fetch('https://api.changes.tg/gifts')"), "fetch('/ext/gapi/gifts')");
assert.strictEqual(
  rewrite('@import url(https://fonts.googleapis.com/css2?family=Inter); src:url(https://fonts.gstatic.com/s/a.woff2)'),
  '@import url(/ext/gfonts/css2?family=Inter); src:url(/ext/gstatic/s/a.woff2)',
);
assert.strictEqual(rewrite('https://t.me/xnightonline'), 'https://t.me/xnightonline', 'other hosts untouched');
console.log('ext: all checks passed');
