// ZB: per a instal·lar la web com una app. Sempre intenta la versió nova de la xarxa;
// només fa servir la còpia guardada si no hi ha connexió.
const C = 'zb-v1';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== C) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Firebase, Google i altres: directe
  // Fitxers amb empremta al nom (d/a-xxxx.bin): no canvien mai, es poden servir de la còpia
  if (/\/d\/[ax]-[0-9a-f]+\.bin$/.test(u.pathname) || /^\/fonts\/.+\.woff2$/.test(u.pathname)) {
    e.respondWith(caches.open(C).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // La resta (pàgina, g.bin, icones…): primer la xarxa, i la còpia si no hi ha connexió.
  // Per a la pàgina: si la xarxa tarda més de 4 s (cobertura dolenta), es mostra la còpia guardada
  // en lloc de deixar la pantalla en blanc; la versió nova es guarda igualment per a la pròxima vegada.
  const net = fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const cp = r.clone(); caches.open(C).then((c) => c.put(e.request, cp)); }
    return r;
  });
  const cached = async () => (await caches.match(e.request)) || (e.request.mode === 'navigate' ? (await caches.match('/')) || (await caches.match('/index.html')) : undefined);
  if (e.request.mode === 'navigate') {
    e.respondWith(new Promise((res) => {
      let done = false;
      const t = setTimeout(async () => { const c = await cached(); if (c && !done) { done = true; res(c); } }, 4000);
      net.then((r) => { if (!done) { done = true; clearTimeout(t); res(r); } })
        .catch(async () => { clearTimeout(t); if (!done) { done = true; res((await cached()) || Response.error()); } });
    }));
    e.waitUntil(net.catch(() => {}));
    return;
  }
  e.respondWith(net.catch(async () => (await cached()) || Response.error()));
});

// Avisos del Joc ZB
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'ZB', { body: d.body || '', tag: d.tag || 'zb', icon: '/img/zb-192.png', badge: '/img/zb-192.png', data: { url: d.url || '/joc' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/joc', self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { await c.focus(); if ('navigate' in c) try { await c.navigate(url); } catch (_) {} return; } }
    await self.clients.openWindow(url);
  })());
});
