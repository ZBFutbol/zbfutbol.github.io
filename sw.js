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
  if (/\/d\/[ax]-[0-9a-f]+\.bin$/.test(u.pathname)) {
    e.respondWith(caches.open(C).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // La resta (pàgina, g.bin, icones…): primer la xarxa, i la còpia només si no hi ha connexió
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const cp = r.clone(); caches.open(C).then((c) => c.put(e.request, cp)); }
    return r;
  }).catch(async () => (await caches.match(e.request)) || (e.request.mode === 'navigate' ? (await caches.match('/')) || (await caches.match('/index.html')) || Response.error() : Response.error())));
});
