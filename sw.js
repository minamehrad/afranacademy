const C = 'afran-v13', A = ['./', './index.html', './cloud.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './logo-96.png', './favicon-64.png', './apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(A)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== C).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || e.request.url.includes('supabase.co')) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const x = r.clone(); caches.open(C).then(c => c.put(e.request, x)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});
