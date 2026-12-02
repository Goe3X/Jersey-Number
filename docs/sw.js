// @ts-check
// Service Worker: macht die App installierbar und startet sie auch bei schlechtem Netz.
// Nur Dateien der App werden zwischengespeichert (zuerst Netz, sonst Zwischenspeicher).
// Anfragen an Supabase (Daten, Anmeldung) laufen immer direkt und werden nie gespeichert.
const CACHE = 'rn-v1';
/** @type {any} */
const sw = self;

sw.addEventListener('install', () => sw.skipWaiting());
sw.addEventListener('activate', (/** @type {any} */ e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await sw.clients.claim();
  })());
});
sw.addEventListener('fetch', (/** @type {any} */ e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== sw.location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch {
      const treffer = await caches.match(req);
      if (treffer) return treffer;
      throw new Error('offline');
    }
  })());
});
