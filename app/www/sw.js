/* Keeps Inara on the phone so it opens without internet, and brings new versions. tools/release.cjs sets VERSION and
   FILES. A new version downloads in the background and waits; the page switches to it (message "skip-waiting") when
   she leaves the app or taps Update now, after saving. Her stories are not here (they're in IndexedDB). */
var VERSION = '0.2.20261203.0005';
var FILES = ['./', 'index.html', 'style.css', 'version.js', 'replies.js', 'core.js', 'store.js', 'app.js',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'manifest.webmanifest'];
var CACHE = 'inara-' + VERSION;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () {
    // the very first install has nothing to wait for
    return self.registration.active ? null : self.skipWaiting();
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('inara-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('message', function (e) { if (e.data === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      if (req.mode === 'navigate') return c.match('index.html').then(function (page) { return page || fetch(req); });
      return fetch(req);
    });
  }));
});
