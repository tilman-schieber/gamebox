// Service worker for the whole collection: every game works offline.
// Install caches all files listed below; requests are answered from the cache
// at once and the cache is refreshed in the background (stale-while-revalidate),
// so a changed file shows up on the next visit.
// The ASSETS list is written by `node tools/update-sw.js`; run it after adding files.
const CACHE = 'gamebox-v2';
const ASSETS = [
  // assets:start
  './',
  './games/2048/',
  './games/beams/',
  './games/blocks/',
  './games/bridges/',
  './games/crowns/',
  './games/flood-it/',
  './games/hearts/',
  './games/klondike/',
  './games/lanterns/',
  './games/links/',
  './games/meltdown/',
  './games/merge-drop/',
  './games/minesweeper/',
  './games/nonogram/',
  './games/pipes/',
  './games/pour/',
  './games/sokoban/',
  './games/sudoku/',
  './games/terra/',
  './games/tumble/',
  './games/2048/game.js',
  './games/2048/icon-192.png',
  './games/2048/icon-512.png',
  './games/2048/icon.svg',
  './games/2048/index.html',
  './games/2048/style.css',
  './games/beams/beams.js',
  './games/beams/index.html',
  './games/beams/style.css',
  './games/blocks/blocks.js',
  './games/blocks/index.html',
  './games/blocks/style.css',
  './games/bridges/bridges.js',
  './games/bridges/index.html',
  './games/bridges/style.css',
  './games/crowns/crowns.js',
  './games/crowns/index.html',
  './games/crowns/style.css',
  './games/flood-it/flood-it.js',
  './games/flood-it/index.html',
  './games/flood-it/style.css',
  './games/hearts/hearts.js',
  './games/hearts/index.html',
  './games/hearts/style.css',
  './games/klondike/index.html',
  './games/klondike/klondike.js',
  './games/klondike/style.css',
  './games/lanterns/index.html',
  './games/lanterns/lanterns.js',
  './games/lanterns/style.css',
  './games/links/index.html',
  './games/links/links.js',
  './games/links/style.css',
  './games/meltdown/art.js',
  './games/meltdown/index.html',
  './games/meltdown/levels.js',
  './games/meltdown/meltdown.js',
  './games/meltdown/style.css',
  './games/meltdown/ui.js',
  './games/merge-drop/index.html',
  './games/merge-drop/merge-drop.js',
  './games/merge-drop/style.css',
  './games/minesweeper/index.html',
  './games/minesweeper/minesweeper.js',
  './games/minesweeper/style.css',
  './games/nonogram/index.html',
  './games/nonogram/nonogram.js',
  './games/nonogram/puzzles.js',
  './games/nonogram/style.css',
  './games/pipes/index.html',
  './games/pipes/pipes.js',
  './games/pipes/style.css',
  './games/pour/index.html',
  './games/pour/pour.js',
  './games/pour/style.css',
  './games/shared/base.css',
  './games/shared/cards.css',
  './games/shared/gamebox.js',
  './games/shared/theme.css',
  './games/shared/theme.js',
  './games/sokoban/index.html',
  './games/sokoban/levels.js',
  './games/sokoban/sokoban.js',
  './games/sokoban/style.css',
  './games/sudoku/index.html',
  './games/sudoku/style.css',
  './games/sudoku/sudoku.js',
  './games/terra/art.js',
  './games/terra/index.html',
  './games/terra/levels.js',
  './games/terra/style.css',
  './games/terra/terra.js',
  './games/terra/ui.js',
  './games/tumble/index.html',
  './games/tumble/style.css',
  './games/tumble/tumble.js',
  './icon-192.png',
  './icon-512.png',
  './icon.svg',
  './index.html',
  './manifest.webmanifest',
  // assets:end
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
  const sameOrigin = new URL(event.request.url).origin === self.location.origin;
  // Network first, so a reload always shows the newest files; 'no-cache'
  // revalidates with the server instead of trusting the browser's HTTP cache.
  // The cache is the fallback when offline. Query strings (?mode=daily) don't
  // change the file.
  event.respondWith(
    fetch(event.request, sameOrigin ? { cache: 'no-cache' } : undefined)
      .then(async (res) => {
        if (res.ok && sameOrigin) await (await caches.open(CACHE)).put(event.request, res.clone());
        return res;
      })
      .catch(async (err) => {
        const hit = await caches.match(event.request, { ignoreSearch: true });
        if (hit) return hit;
        throw err;
      })
  );
});
