/**
 * Web Push: alerts on the phone/computer while ClipDrop is closed.
 * iPhone/iPad: only works after "Add to Home Screen" (iOS 16.4+), opened from the home-screen icon.
 */
import { config } from './config'
import { rpc } from './api'

export type PushState = 'unsupported' | 'needs-install' | 'not-configured' | 'denied' | 'off' | 'on'

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true

function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function supported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' })
}

export async function getPushState(): Promise<PushState> {
  if (!supported()) return isIos() && !isStandalone() ? 'needs-install' : 'unsupported'
  if (!config.vapidPublicKey) return 'not-configured'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

async function save(sub: PushSubscription) {
  const j = sub.toJSON()
  await rpc('save_push_subscription', {
    _endpoint: sub.endpoint, _p256dh: j.keys?.p256dh, _auth: j.keys?.auth, _user_agent: navigator.userAgent.slice(0, 300),
  })
}

export async function enablePush(): Promise<PushState> {
  const state = await getPushState()
  if (state !== 'off' && state !== 'on') return state
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const reg = await registration()
  await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  const key = base64UrlToBytes(config.vapidPublicKey!)
  // A subscription made with an old server key can't receive messages: replace it.
  const current = sub?.options.applicationServerKey
  if (sub && current && !sameBytes(new Uint8Array(current), key)) { await sub.unsubscribe(); sub = null }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  await save(sub)
  return 'on'
}

export async function disablePush(): Promise<PushState> {
  const reg = supported() ? await navigator.serviceWorker.getRegistration('/') : undefined
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await rpc('delete_push_subscription', { _endpoint: sub.endpoint }).catch(() => {})
    await sub.unsubscribe().catch(() => {})
  }
  return getPushState()
}

/** Re-sends this browser's subscription after sign-in, so alerts follow the signed-in person. */
export async function syncPushSubscription() {
  if (!supported() || !config.vapidPublicKey || Notification.permission !== 'granted') return
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  if (sub) await save(sub).catch(() => {})
}

/** On sign-out: stop alerts for the person leaving this device. */
export async function forgetPushOnSignOut() {
  if (!supported()) return
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  if (sub) await rpc('delete_push_subscription', { _endpoint: sub.endpoint }).catch(() => {})
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}
