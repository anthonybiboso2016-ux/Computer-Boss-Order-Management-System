const CACHE_NAME = 'computer-boss-mobile-v25';
const APP_SHELL = [
  './mobile.html',
  './style.css',
  './mobile.css',
  './script.js',
  './Boss%20Order.mp3',
  './manifest.webmanifest',
  './app-icon.svg',
  './app-icon-192.png',
  './app-icon-512.png',
  './Dashboard%20Icon.png',
  './Payments%20Icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE_NAME).then(function (cache) {
    return cache.addAll(APP_SHELL);
  }));
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (cacheNames) {
    return Promise.all(cacheNames.filter(function (name) {
      return name !== CACHE_NAME;
    }).map(function (name) {
      return caches.delete(name);
    }));
  }));
  self.clients.claim();
});

self.addEventListener('push', function (event) {
  if (!event.data) {
    console.warn('Received an empty order push payload.');
    return;
  }

  event.waitUntil((async function () {
    let payload;
    try {
      payload = event.data.json();
    } catch (error) {
      console.warn('Could not parse the order push payload:', error);
      return;
    }

    const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visibleClient = openClients.find(function (client) {
      return client.visibilityState === 'visible';
    });
    if (visibleClient && payload.kind !== 'daily_reminder') {
      visibleClient.postMessage({ type: 'order-push', payload: payload });
      return;
    }

    await self.registration.showNotification(payload.title || 'Order update', {
      body: payload.body || 'There is a new order update.',
      icon: './app-icon-192.png',
      badge: './app-icon-192.png',
      tag: payload.tag || 'order-update',
      data: { url: './mobile.html' }
    });
  })());
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil((async function () {
    const targetUrl = new URL('./mobile.html', self.location.origin).href;
    const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (let index = 0; index < openClients.length; index += 1) {
      const client = openClients[index];
      if (client.url.indexOf(self.location.origin) === 0 && 'focus' in client) {
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(targetUrl);
  })());
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then(function (response) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(function (cache) { cache.put('./mobile.html', copy); });
      return response;
    }).catch(function () {
      return caches.match('./mobile.html');
    }));
    return;
  }

  // Prefer current app code and styles online, with the precached app shell as
  // an offline fallback.
  const coreAsset = ['script.js', 'style.css', 'mobile.css'].some(function (file) {
    return requestUrl.pathname.endsWith('/' + file);
  });
  if (coreAsset) {
    event.respondWith(fetch(event.request).then(function (response) {
      if (!response.ok) return response;
      const copy = response.clone();
      caches.open(CACHE_NAME).then(function (cache) { cache.put(event.request, copy); });
      return response;
    }).catch(function () {
      const file = requestUrl.pathname.split('/').pop();
      return caches.match(event.request).then(function (cached) {
        return cached || caches.match('./' + file);
      });
    }));
    return;
  }

  event.respondWith(caches.match(event.request).then(function (cached) {
    if (cached) return cached;
    return fetch(event.request);
  }));
});
