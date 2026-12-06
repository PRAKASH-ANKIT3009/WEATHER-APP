self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open('mausam-saathi-shell-v1');
    await cache.addAll(['/', '/style.css', '/script.js', '/manifest.webmanifest', '/assets/images/pwa-icon.svg', '/assets/images/pwa-icon-192.png', '/assets/images/pwa-icon-512.png']);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('mausam-saathi-') && name !== 'mausam-saathi-shell-v1' && name !== 'mausam-saathi-weather-v1').map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname === '/api/weather') {
    event.respondWith((async () => {
      const cache = await caches.open('mausam-saathi-weather-v1');
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        return new Response(JSON.stringify({ error: 'You are offline and there is no saved forecast for this place yet.' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
    })());
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) (await caches.open('mausam-saathi-shell-v1')).put('/', response.clone());
        return response;
      } catch { return (await caches.match('/')) || Response.error(); }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/') || ['/style.css', '/script.js', '/manifest.webmanifest'].includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open('mausam-saathi-shell-v1');
      const cached = await cache.match(request);
      if (cached) {
        event.waitUntil(fetch(request).then(response => response.ok && cache.put(request, response)).catch(() => {}));
        return cached;
      }
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text() || 'A weather update is available.' }; }
  const title = payload.title || 'Mausam Saathi alert';
  const options = {
    body: payload.body || 'Open the app to see the forecast.',
    icon: '/assets/images/favicon-32x32.png',
    badge: '/assets/images/favicon-32x32.png',
    tag: payload.key || 'weather-alert',
    renotify: false,
    data: { url: payload.url || '/' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = clients.find(client => client.url.startsWith(self.location.origin));
    if (existing) { await existing.focus(); return; }
    await self.clients.openWindow(destination);
  })());
});
