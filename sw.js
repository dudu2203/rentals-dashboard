// Service worker: התקנה כאפליקציה, עבודה בקליטה חלשה, והתראות Push
const CACHE = 'rentals-v1';
const SHELL = ['./', './index.html', './style.css', './app.js', './parse.js', './alerts-core.js', './manifest.webmanifest', './icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // רשת קודם, ואם אין קליטה — מהמטמון
  e.respondWith(fetch(e.request).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('./'))));
});
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch (err) { d = { title: 'שכירויות', body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    if (self.navigator.setAppBadge && d.badge) { try { await self.navigator.setAppBadge(d.badge); } catch (x) { } }
    await self.registration.showNotification(d.title || 'שכירויות', {
      body: d.body || '', icon: './icons/icon-192.png', badge: './icons/badge-72.png', dir: 'rtl', lang: 'he',
      tag: d.tag, renotify: !!d.tag, data: { url: d.url || './?tab=alerts' },
    });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './?tab=alerts', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
