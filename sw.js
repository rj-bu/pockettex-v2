/* PocketTeX service worker: makes the app and the TeX engine work offline. */
const VERSION = 'v5';
const APP_CACHE = 'pockettex-app-' + VERSION;
const ENGINE_CACHE = 'pockettex-engine';   // big engine files; kept across app updates

const APP_FILES = [
  './', 'index.html', 'style.css', 'app.js', 'engine.js', 'latex.js', 'templates.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png',
  'vendor/codemirror.min.js', 'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/jszip.min.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k !== APP_CACHE && k !== ENGINE_CACHE) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

const isEngineFile = (url) => url.pathname.includes('/busytex/') || url.pathname.endsWith('/extras.zip');

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  const key = url.origin + url.pathname; // ignore ?query and request mode differences

  if (isEngineFile(url)) {
    // Engine files never change: cache first; download once and keep.
    e.respondWith((async () => {
      const cache = await caches.open(ENGINE_CACHE);
      if (e.request.cache !== 'reload') {
        const hit = await cache.match(key);
        if (hit) return hit;
      }
      try {
        const r = await fetch(url.href, { cache: 'no-store' });
        if (r.ok) await cache.put(key, r.clone());
        return r;
      } catch (err) {
        const hit = await cache.match(key);
        return hit || new Response('Offline and not downloaded yet', { status: 503 });
      }
    })());
    return;
  }

  // App files: cache first, refresh in the background.
  e.respondWith((async () => {
    const cached = await caches.match(key) || await caches.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(async (r) => {
      if (r.ok) (await caches.open(APP_CACHE)).put(key, r.clone());
      return r;
    }).catch(() => null);
    return cached || (await net) || new Response('Offline', { status: 503 });
  })());
});
