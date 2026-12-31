const CDN = ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.39.0/dist/umd/supabase.js', 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'];
const C = 'afran-v36', A = ['./', './index.html', './finance.js', './sync-core.js', './cloud.js', './extras.js', './flow.js', './logo-choco.png', './logo-cream.png', './logo-sky.png', './logo-burg.png',  './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './logo-96.png', './favicon-64.png', './apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(A).then(() => Promise.all(CDN.map(u => c.add(u).catch(() => {}))))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== C).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || e.request.url.includes('supabase.co')) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const x = r.clone(); caches.open(C).then(c => c.put(e.request, x)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});
