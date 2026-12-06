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
