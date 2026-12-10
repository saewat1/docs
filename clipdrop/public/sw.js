/* ClipDrop service worker — shows Web Push alerts while the app is closed.
 * It does not cache pages or data (the app always loads fresh from the network). */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { title: 'ClipDrop', body: event.data ? event.data.text() : '' } }
  const title = data.title || 'ClipDrop'
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icon-maskable.svg',
    badge: '/favicon.svg',
    tag: data.tag,
    renotify: Boolean(data.tag),
    requireInteraction: data.kind === 'offer',
    data: { url: typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of windows) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus()
        if ('navigate' in w) await w.navigate(target).catch(() => {})
        return
      }
    }
    await self.clients.openWindow(target)
  })())
})
