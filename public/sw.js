const scope = new URL(self.registration.scope)
const cachePrefix = scope.pathname === '/' ? 'dear-someday-assets-' : `dear-someday-assets:${scope.pathname}:`
const cacheName = `${cachePrefix}v3`
const staticAssets = ['mark.svg', 'mark-dark.svg', 'mark-192.png', 'mark-512.png', 'manifest.webmanifest']
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll(staticAssets.map((file) => new URL(file, scope).href))))
})
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
    .map((key) => caches.delete(key)))))
})
self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname) ||
    request.headers.has('authorization') || url.search ||
    !['script', 'style', 'font', 'image', 'manifest'].includes(request.destination) ||
    !/^(assets\/[\w.-]+|mark(-dark|-192|-512)?\.(svg|png)|manifest\.webmanifest)$/.test(url.pathname.slice(scope.pathname.length))) return
  event.respondWith(caches.open(cacheName).then(async (cache) => {
    const saved = await cache.match(request)
    if (saved) return saved
    const response = await fetch(request)
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone())
    return response
  }))
})
