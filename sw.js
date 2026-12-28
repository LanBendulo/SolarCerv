/* Keeps a copy of the app itself, so it opens and explains what is wrong when there is no connection.
   The network always comes first, so an update is never held back. Figures (/api/) are never kept here. */
'use strict';
const CACHE = 'solarcerv-app-7', WAIT = 4000;
const FILES = ['/', '/css/style.css', '/vendor/xlsx.full.min.js', '/js/core.js', '/js/flow.js', '/js/alerts.js', '/js/bills.js', '/js/sky.js', '/js/source.js', '/js/charts.js', '/js/picture.js', '/js/forecast.js', '/js/home.js', '/js/day.js', '/js/billbook.js', '/js/summary.js', '/js/savings.js', '/js/records.js', '/js/push.js', '/js/settings.js', '/js/demo.js', '/js/facts.js', '/js/sprite.js', '/js/sol.js', '/js/app.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k.startsWith('solarcerv-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
/* A notification from the online version. Its words arrive ready made. */
self.addEventListener('push', e => {
  let m = {}; try { m = e.data.json(); } catch (x) { /* shown without words rather than not at all */ }
  e.waitUntil(self.registration.showNotification(m.title || 'SolarCerv', { body: m.body || 'Open SolarCerv to see what is new.', tag: m.tag || 'solarcerv', renotify: true, icon: '/icons/icon-192.png', badge: '/icons/badge.png', data: { url: m.url } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const to = new URL((e.notification.data || {}).url || '/', location.origin);
  if (to.origin !== location.origin) return;
  e.waitUntil(clients.matchAll({ type: 'window' }).then(async all => {
    const c = all[0];
    if (!c) return clients.openWindow(to.href);
    await c.focus().catch(() => {}); c.postMessage({ open: to.hash });
  }));
});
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
