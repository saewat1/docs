import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { freshDb, expectError, type TestDb } from './helpers'
import { runPushJobs } from '../../supabase/functions/_shared/push-sender'

let db: TestDb
beforeEach(async () => { db = await freshDb() })
afterEach(() => db.close())

const keys = () => ({ _p256dh: randomBytes(65).toString('base64url'), _auth: randomBytes(16).toString('base64url') })
const endpoint = () => `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString('hex')}`

async function device(user: string, ep = endpoint(), k = keys()) {
  await db.rpc(user, 'save_push_subscription', { _endpoint: ep, ...k, _user_agent: 'test' })
  return { endpoint: ep, ...k }
}
const notify = (user: string, kind = 'tip', title = 'You got a tip!') =>
  db.sql(`select public.notify_user($1, $2, $3, 'body text', null, '/driver/earnings')`, [user, kind, title])
const pushState = async (user: string) =>
  (await db.sql(`select push_state from public.notifications where user_id = $1 order by created_at desc limit 1`, [user]))[0]?.push_state

describe('web push subscriptions', () => {
  it('requires sign-in and an https endpoint', async () => {
    await expectError(db.anon('save_push_subscription', { _endpoint: endpoint(), ...keys() }), /permission denied|sign in/i)
    const u = await db.user('driver')
    await expectError(db.rpc(u, 'save_push_subscription', { _endpoint: 'http://10.0.0.1/x', ...keys() }), /invalid push address/)
  })

  it('keeps keys away from clients: the table is not readable and worker RPCs are server-only', async () => {
    const u = await db.user('driver')
    await device(u)
    await expectError(db.sqlAs(u, 'select * from public.push_subscriptions'), /permission denied/)
    await expectError(db.rpc(u, 'svc_push_jobs', { _limit: 10 }), /permission denied/)
    await expectError(db.rpc(u, 'svc_push_result', { _notification_id: u }), /permission denied/)
  })

  it('queues pushes only for people with a device', async () => {
    const withDevice = await db.user('driver')
    const without = await db.user('driver')
    await device(withDevice)
    await notify(withDevice)
    await notify(without)
    expect(await pushState(withDevice)).toBe('pending')
    expect(await pushState(without)).toBeNull()
  })

  it('will not move a device to another account unless the caller holds its keys', async () => {
    const a = await db.user('barber')
    const b = await db.user('barber')
    const d = await device(a)
    await expectError(db.rpc(b, 'save_push_subscription', { _endpoint: d.endpoint, ...keys() }), /another account/)
    // Same browser (same keys) after a sign-out/sign-in on a shared phone: allowed.
    await db.rpc(b, 'save_push_subscription', { _endpoint: d.endpoint, _p256dh: d._p256dh, _auth: d._auth })
    const [row] = await db.sql('select user_id from public.push_subscriptions where endpoint = $1', [d.endpoint])
    expect(row.user_id).toBe(b)
  })

  it('only deletes your own device', async () => {
    const a = await db.user('barber')
    const b = await db.user('barber')
    const d = await device(a)
    await db.rpc(b, 'delete_push_subscription', { _endpoint: d.endpoint })
    expect(await db.sql('select 1 from public.push_subscriptions where endpoint = $1', [d.endpoint])).toHaveLength(1)
    await db.rpc(a, 'delete_push_subscription', { _endpoint: d.endpoint })
    expect(await db.sql('select 1 from public.push_subscriptions where endpoint = $1', [d.endpoint])).toHaveLength(0)
  })
})

describe('push worker', () => {
  const sent: { endpoint: string; payload: any; ttl: number; urgency: string }[] = []
  const deps = (fail: Record<string, number> = {}) => ({
    rpc: (fn: string, args: Record<string, unknown>) => db.svc(fn, args),
    send: async (s: { endpoint: string }, payload: string, o: { TTL: number; urgency: string }) => {
      if (fail[s.endpoint]) throw Object.assign(new Error(`HTTP ${fail[s.endpoint]}`), { statusCode: fail[s.endpoint] })
      sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload), ttl: o.TTL, urgency: o.urgency })
    },
  })
  beforeEach(() => { sent.length = 0 })

  it('delivers to every device once, then marks the notification sent', async () => {
    const u = await db.user('driver')
    const d1 = await device(u)
    const d2 = await device(u)
    await notify(u)
    const r = await runPushJobs(deps())
    expect(r).toMatchObject({ jobs: 1, delivered: 2 })
    expect(sent.map((s) => s.endpoint).sort()).toEqual([d1.endpoint, d2.endpoint].sort())
    expect(sent[0].payload).toMatchObject({ title: 'You got a tip!', body: 'body text', url: '/driver/earnings' })
    expect(await pushState(u)).toBe('sent')
    expect((await runPushJobs(deps())).jobs).toBe(0)
  })

  it('removes devices the push service says are gone, and retries temporary failures', async () => {
    const u = await db.user('driver')
    const gone = await device(u)
    const flaky = await device(u)
    await notify(u)
    const r = await runPushJobs(deps({ [gone.endpoint]: 410, [flaky.endpoint]: 503 }))
    expect(r).toMatchObject({ jobs: 1, delivered: 0, gone: 1, failed: 1 })
    expect(await db.sql('select endpoint from public.push_subscriptions where user_id = $1', [u]))
      .toEqual([{ endpoint: flaky.endpoint }])
    expect(await pushState(u)).toBe('pending') // will be retried
    await runPushJobs(deps({ [flaky.endpoint]: 503 }))
    await runPushJobs(deps({ [flaky.endpoint]: 503 }))
    expect(await pushState(u)).toBe('failed') // gives up after 3 attempts
  })

  it('never contacts non-push-service addresses and drops those devices', async () => {
    const u = await db.user('driver')
    const evil = await device(u, 'https://169.254.169.254/latest/meta-data')
    await notify(u)
    const r = await runPushJobs(deps())
    expect(r).toMatchObject({ delivered: 0, gone: 1 })
    expect(sent).toHaveLength(0)
    expect(await db.sql('select 1 from public.push_subscriptions where endpoint = $1', [evil.endpoint])).toHaveLength(0)
  })

  it('sends offers urgently with a short time-to-live, and drops stale or already-read alerts', async () => {
    const u = await db.user('driver')
    await device(u)
    await db.setSettings({ offer_timeout_seconds: 45 })
    await notify(u, 'offer', 'New delivery offer')
    await runPushJobs(deps())
    expect(sent[0]).toMatchObject({ ttl: 45, urgency: 'high', payload: { kind: 'offer' } })

    await notify(u, 'tip', 'old')
    await db.sql(`update public.notifications set created_at = now() - interval '11 minutes' where title = 'old'`)
    await notify(u, 'tip', 'seen')
    await db.sql(`update public.notifications set read_at = now() where title = 'seen'`)
    expect((await runPushJobs(deps())).jobs).toBe(0)
    const states = await db.sql(`select title, push_state from public.notifications where user_id = $1 order by title`, [u])
    expect(states).toEqual([
      { title: 'New delivery offer', push_state: 'sent' }, { title: 'old', push_state: 'expired' }, { title: 'seen', push_state: 'skipped' }])
  })

  it('pushes a real offer from dispatch to the courier', async () => {
    const store = await db.store()
    const product = await db.product(store, { stock: 10 })
    const customer = await db.user('barber')
    const addr = await db.address(customer)
    const driver = await db.driver(33.751, -84.39)
    await device(driver)
    await db.paidOrder(customer, store, addr, product)
    await db.tick()
    await runPushJobs(deps())
    expect(sent.find((s) => s.payload.kind === 'offer')?.payload).toMatchObject({ title: 'New delivery offer', url: '/driver/offers' })
  })
})
