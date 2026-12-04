// Minimal service worker for installability + a fast app-shell cache.
const CACHE = 'crowdtrails-v4';
// Relative so the same worker functions at the host root (crowd.xtrails.net) and under
// /World-network/ (GitHub Pages);
// these resolve against the worker's own URL.
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './apple-touch-icon.png',
];
const FALLBACK = './index.html';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  // The xTrails help desk (/help/...) is served by its own worker: pass it to the network untouched.
  const url = new URL(request.url);
  if (url.origin === location.origin && (url.pathname === '/help' || url.pathname.startsWith('/help/'))) return;
  // Only handle same-origin GETs; let API/proxy calls pass through to the network.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(request).then((r) => r || caches.match(FALLBACK))),
  );
});
