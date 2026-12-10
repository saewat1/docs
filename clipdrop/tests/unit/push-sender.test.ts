import { describe, expect, it } from 'vitest'
import { createECDH, randomBytes } from 'node:crypto'
import webpush from 'web-push'
// @ts-expect-error http_ece ships without types (it is web-push's own encryption library)
import ece from 'http_ece'
import { buildPayload, isAllowedPushEndpoint } from '../../supabase/functions/_shared/push-sender'

describe('push endpoint allowlist', () => {
  it.each([
    ['https://fcm.googleapis.com/fcm/send/abc', true],
    ['https://updates.push.services.mozilla.com/wpush/v2/abc', true],
    ['https://web.push.apple.com/QH-abc', true],
    ['https://wns2-by3p.notify.windows.com/w/?token=abc', true],
    ['http://fcm.googleapis.com/fcm/send/abc', false],
    ['https://fcm.googleapis.com:8443/fcm/send/abc', false],
    ['https://user:pw@fcm.googleapis.com/x', false],
    ['https://169.254.169.254/latest/meta-data', false],
    ['https://localhost/x', false],
    ['https://fcm.googleapis.com.evil.example/x', false],
    ['https://evilnotify.windows.com/x', false],
    ['not a url', false],
  ])('%s → %s', (url, ok) => expect(isAllowedPushEndpoint(url)).toBe(ok))

  it('accepts extra hosts only when configured', () => {
    expect(isAllowedPushEndpoint('https://push.example.org/x')).toBe(false)
    expect(isAllowedPushEndpoint('https://push.example.org/x', ['push.example.org'])).toBe(true)
  })
})

describe('push payload', () => {
  const base = { notification_id: 'n1', kind: 'message', title: 'New message · Order #12', body: 'On my way', order_id: 'o1' }
  it('only links inside the app', () => {
    expect(JSON.parse(buildPayload({ ...base, link: '/orders/o1' })).url).toBe('/orders/o1')
    expect(JSON.parse(buildPayload({ ...base, link: '//evil.example' })).url).toBe('/')
    expect(JSON.parse(buildPayload({ ...base, link: 'https://evil.example' })).url).toBe('/')
    expect(JSON.parse(buildPayload({ ...base, link: null })).url).toBe('/')
  })
  it('collapses repeat alerts for the same order and stays small', () => {
    const p = JSON.parse(buildPayload({ ...base, link: null, body: 'x'.repeat(5000) }))
    expect(p.tag).toBe('chat-o1')
    expect(p.body).toHaveLength(240)
    expect(JSON.parse(buildPayload({ ...base, kind: 'order_en_route', link: null })).tag).toBe('order-o1')
  })
})

describe('web push encryption (RFC 8291) with VAPID', () => {
  it('produces a message only the subscribed browser can decrypt', async () => {
    // The "browser": its own key pair and auth secret, like PushManager.subscribe() makes.
    const browser = createECDH('prime256v1')
    browser.generateKeys()
    const authSecret = randomBytes(16)
    const vapid = webpush.generateVAPIDKeys()
    const payload = buildPayload({ notification_id: 'n1', kind: 'offer', title: 'New delivery offer', body: 'Order #7', link: '/driver/offers', order_id: 'o7' })

    const req = webpush.generateRequestDetails(
      { endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: { p256dh: browser.getPublicKey('base64url'), auth: authSecret.toString('base64url') } },
      payload,
      { vapidDetails: { subject: 'mailto:dev@example.com', publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 60, urgency: 'high' },
    )
    expect(req.headers['Content-Encoding']).toBe('aes128gcm')
    expect(String(req.headers.Authorization)).toMatch(new RegExp(`^vapid t=.+, k=${vapid.publicKey}$`))
    expect(req.headers.TTL).toBe(60)
    expect(req.headers.Urgency).toBe('high')
    expect(Buffer.from(req.body as Buffer).toString('utf8')).not.toContain('New delivery offer')

    const plain = ece.decrypt(req.body, { version: 'aes128gcm', privateKey: browser, authSecret: authSecret.toString('base64url') })
    expect(JSON.parse(plain.toString('utf8'))).toMatchObject({ kind: 'offer', title: 'New delivery offer', url: '/driver/offers' })
  })
})
