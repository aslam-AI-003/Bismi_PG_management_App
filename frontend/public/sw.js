// Service Worker for Bismi PG Management App - ASVEN Technology
// Network-first: users always get the latest deploy. The cache is only an offline fallback.
const CACHE_NAME = 'bismi-pg-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Only same-origin GET over http(s). Skips API calls, extensions and uploads.
  if (req.method !== 'GET' || !url.protocol.startsWith('http') || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        // Cache real files only (not the HTML fallback Vercel returns for missing paths)
        const isHtml = (res.headers.get('content-type') || '').includes('text/html');
        if (res.ok && (!isHtml || req.mode === 'navigate')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('/index.html')))
  );
});
