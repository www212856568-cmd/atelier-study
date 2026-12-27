/* ATELIER · 研习室 Offline Service Worker (Android Tablet PWA Support) */
const CACHE_NAME = 'atelier-study-v2.5.0';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './audio-engine.js',
  './music-hub.js',
  './scene-engine.js',
  './kugou-lyrics.js',
  './updater.js',
  './app.js',
  './manifest.json',
  './assets/icon-192.svg',
  './assets/icon-512.svg',
  './assets/scenes/fuji-snow.jpg',
  './assets/scenes/fuji-pagoda.jpg',
  './assets/scenes/winter-pine.jpg',
  './assets/scenes/aurora-lake.jpg',
  './assets/scenes/starry-mountain.jpg',
  './assets/scenes/misty-forest.jpg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // Never intercept Range video requests (Cache.put rejects HTTP 206 Partial Content)
  if (req.headers.get('range')) return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return;
  if (/\.(mp4|webm)$/i.test(url.pathname)) return;
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
