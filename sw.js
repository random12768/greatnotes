const VERSION = 'greatnotes-v3';
const SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;

const APP_SHELL = [
  './',
  './index.html',
  './app.js',
  './common.js',
  './export.js',
  './manifest.json',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './lib/pdf.min.js',
  './lib/pdf.worker.min.js',
  './lib/pdf-lib.min.js',
  './lib/fontkit.umd.min.js',
  './lib/fonts/DejaVuSans.ttf', './lib/fonts/bricolage-grotesque-latin-600-normal.woff2', './lib/fonts/bricolage-grotesque-latin-800-normal.woff2',
];

const RUNTIME_PREFIXES = ['./lib/cmaps/', './lib/standard_fonts/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('greatnotes-') && !key.startsWith(VERSION))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function isRuntimePath(url) {
  const path = url.pathname;
  return RUNTIME_PREFIXES.some((prefix) => {
    const abs = new URL(prefix, self.registration.scope).pathname;
    return path.startsWith(abs);
  });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const matchOpts = { ignoreSearch: true };

  // Runtime caching: CMaps and standard fonts, cache-first, store on network success
  if (isRuntimePath(url)) {
    event.respondWith(
      caches.match(request, matchOpts).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // Navigation: cache-first, fall back to cached index.html when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match(request, matchOpts).then((cached) => {
        if (cached) return cached;
        return fetch(request).catch(() =>
          caches.match('./index.html', matchOpts)
        );
      })
    );
    return;
  }

  // Everything else: cache-first
  event.respondWith(
    caches.match(request, matchOpts).then((cached) => {
      if (cached) return cached;
      return fetch(request);
    })
  );
});
