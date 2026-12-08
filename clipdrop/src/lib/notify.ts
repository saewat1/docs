/** In-app + (when permitted and the tab is in the background) browser notifications. */
export async function requestBrowserNotifications() {
  if (!('Notification' in window)) return 'unsupported' as const
  if (Notification.permission === 'default') return Notification.requestPermission()
  return Notification.permission
}

export function browserNotify(title: string, body: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.visibilityState === 'visible') return
  try { new Notification(title, { body, icon: '/favicon.svg', tag: title }) } catch { /* some mobile browsers require a service worker */ }
}
