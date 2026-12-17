// Vite injects the version and hashed build assets in production.
const CACHE_PREFIX = 'bundang-bus-admin-';
const CACHE_NAME = CACHE_PREFIX + '5.0.0-' + (typeof BUILD_REVISION === 'undefined' ? 'unversioned' : BUILD_REVISION);
const STATIC_ASSETS = ['/admin', '/admin.html', '/admin-manifest.json', '/admin-manifest.webmanifest', '/icons/admin-icon.svg', '/icons/admin-icon-192.png', '/icons/admin-icon-512.png',
  ...(typeof BUILD_ASSETS === 'undefined' ? [] : BUILD_ASSETS)];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) =>
    key !== CACHE_NAME && key.startsWith(CACHE_PREFIX)
  ).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/functions/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.open(CACHE_NAME).then((cache) => cache.match('/admin.html'))));
  } else if (STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE_NAME).then((cache) => cache.match(url.pathname, { ignoreVary: true }).then((hit) => hit || fetch(request))));
  }
});
