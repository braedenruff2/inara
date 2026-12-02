// A tiny static web server for the tests (localhost counts as a secure page, so the service worker runs, like on
// GitHub Pages). overrides: { '/app/www/version.js': 'text' } serves changed files, e.g. to test an update.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json' };
function serve(root) {
  const overrides = {};
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    let p = u.endsWith('/') ? u + 'index.html' : u;
    const head = { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (overrides[p] != null) { res.writeHead(200, head); res.end(overrides[p]); return; }
    const f = path.join(root, p);
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, head); fs.createReadStream(f).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ url: 'http://localhost:' + server.address().port, overrides, close: () => server.close() })));
}
module.exports = { serve };
