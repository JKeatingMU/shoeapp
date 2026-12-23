const SHELL = 'shoeapp-shell-v5';
const IMG = 'shoeapp-img-v1';
const SHELL_FILES = ['./', 'index.html', 'style.css', 'app.js', 'xlsx-import.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    await self.clients.claim();
    for (const k of await caches.keys()) if (k.startsWith('shoeapp-') && k !== SHELL && k !== IMG) await caches.delete(k);
    const res = await fetch('data.json', { cache: 'no-cache' }).catch(() => null);
    if (!res || !res.ok) return;
    const data = await res.json();
    const c = await caches.open(IMG);
    const have = new Set((await c.keys()).map((r) => new URL(r.url).pathname));
    for (const r of data.records) {
      if (!r.img) continue;
      const u = new URL(`img/t/${r.img}`, self.registration.scope);
      if (!have.has(u.pathname)) { try { await c.add(u); } catch {} }
    }
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/img/')) {
    e.respondWith(caches.open(IMG).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) caches.open(SHELL).then((c) => c.put(e.request, res.clone()));
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
