/* Keeps a copy of the app itself, so it opens and explains what is wrong when there is no connection.
   The network always comes first, so an update is never held back. Figures (/api/) are never kept here. */
'use strict';
const CACHE = 'solarcerv-app-4', WAIT = 4000;
const FILES = ['/', '/css/style.css', '/vendor/xlsx.full.min.js', '/js/core.js', '/js/flow.js', '/js/alerts.js', '/js/source.js', '/js/charts.js', '/js/picture.js', '/js/home.js', '/js/day.js', '/js/savings.js', '/js/records.js', '/js/settings.js', '/js/demo.js', '/js/facts.js', '/js/sprite.js', '/js/sol.js', '/js/app.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k.startsWith('solarcerv-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), key = url.pathname === '/index.html' ? '/' : url.pathname;
  if (e.request.method !== 'GET' || url.origin !== location.origin || !FILES.includes(key)) return;
  const net = fetch(e.request).then(async r => {
    if (r.ok && !r.redirected) await (await caches.open(CACHE)).put(key, r.clone());
    return r;
  });
  e.waitUntil(net.catch(() => {}));
  e.respondWith((async () => {
    const kept = await caches.match(key), slow = new Promise(res => setTimeout(res, WAIT));
    if (!kept) return net;
    const r = await Promise.race([net.catch(() => null), slow]);
    return r && r.ok ? r : kept;
  })());
});
