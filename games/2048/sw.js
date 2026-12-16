// Service worker: the game works offline once it has been loaded once.
// Stale-while-revalidate: answer from the cache at once, refresh the cache in the
// background, so a changed file shows up on the next visit without a version bump.
const CACHE = '2048-v3';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './game.js',
  '../shared/theme.css',
  '../shared/base.css',
  '../shared/theme.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const cached = caches.match(event.request);
  const fresh = fetch(event.request).then(async (res) => {
    if (res.ok) await (await caches.open(CACHE)).put(event.request, res.clone());
    return res;
  });
  event.waitUntil(fresh.catch(() => {}));                  // keep the worker alive for the refresh
  event.respondWith(cached.then((hit) => hit || fresh));   // offline and uncached: the fetch error shows
});
