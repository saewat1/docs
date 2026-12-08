import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import pg from 'pg'
import { freshDb, expectError, type TestDb } from './helpers'
import { adminUrl } from '../../dev/db'

// Store at the origin of a small grid; 0.01° latitude ≈ 1.11 km.
const STORE = { lat: 33.75, lng: -84.39 }
const north = (km: number) => STORE.lat + km / 111.2

let db: TestDb
let store: string
let product: string

beforeEach(async () => {
  db = await freshDb()
  await db.setSettings({ delivery_fee_cents: 399, rush_fee_cents: 599, dispatch_initial_radius_km: 8,
                         dispatch_radius_step_km: 4, dispatch_max_radius_km: 24, dispatch_batch_size: 3,
                         driver_base_pay_cents: 600, driver_rush_bonus_cents: 300 })
  store = await db.store(STORE)
  product = await db.product(store, { stock: 100 })
})
afterEach(() => db.close())

async function customer(member: boolean) {
  const id = await db.user('barber')
  if (member) await db.member(id)
  return { id, addr: await db.address(id) }
}

describe('dispatch priority', () => {
  it('orders the queue: member rush > member standard > non-member rush > non-member standard', async () => {
    // Created in the WORST order so creation time alone would give the wrong answer.
    const nonStd = await customer(false)
    const nonRush = await customer(false)
    const memStd = await customer(true)
    const memRush = await customer(true)
    const o4 = await db.paidOrder(nonStd.id, store, nonStd.addr, product, 'standard')
    const o3 = await db.paidOrder(nonRush.id, store, nonRush.addr, product, 'rush')
    const o2 = await db.paidOrder(memStd.id, store, memStd.addr, product, 'standard')
    const o1 = await db.paidOrder(memRush.id, store, memRush.addr, product, 'rush')

    const queue = await db.sql(`select order_id, priority_tier from public.dispatch_queue()`)
    expect(queue.map((q) => q.order_id)).toEqual([o1, o2, o3, o4])
    expect(queue.map((q) => q.priority_tier)).toEqual([1, 2, 3, 4])

    // One courier comes online: the member rush order is offered first.
    const d = await db.driver(north(1), STORE.lng)
    await db.tick()
    expect((await db.offersFor(o1)).map((f) => f.driver_id)).toEqual([d])
    expect(await db.offersFor(o2)).toHaveLength(0)

    // They decline it → the next tier gets the courier, never a lower one.
    const [offer1] = await db.offersFor(o1)
    await db.rpc(d, 'decline_offer', { _offer_id: offer1.id })
    await db.tick()
    expect((await db.offersFor(o2)).filter((f) => f.status === 'offered').map((f) => f.driver_id)).toEqual([d])
    expect(await db.offersFor(o3)).toHaveLength(0)
    expect(await db.offersFor(o4)).toHaveLength(0)
  })

  it('serves the same tier oldest-first (FIFO)', async () => {
    const a = await customer(true)
    const b = await customer(true)
    const newer = await db.paidOrder(a.id, store, a.addr, product, 'rush')
    const older = await db.paidOrder(b.id, store, b.addr, product, 'rush')
    await db.sql(`update public.orders set created_at = now() - interval '10 minutes' where id = $1`, [older])
    const queue = await db.sql(`select order_id from public.dispatch_queue()`)
    expect(queue.map((q) => q.order_id)).toEqual([older, newer])

    const d = await db.driver(north(1), STORE.lng)
    await db.tick()
    expect((await db.offersFor(older)).map((f) => f.driver_id)).toEqual([d])
    expect(await db.offersFor(newer)).toHaveLength(0)
  })

  it('a non-member rush order never jumps ahead of a member standard order', async () => {
    const mem = await customer(true)
    const non = await customer(false)
    const memberStandard = await db.paidOrder(mem.id, store, mem.addr, product, 'standard')
    const nonMemberRush = await db.paidOrder(non.id, store, non.addr, product, 'rush')
    await db.sql(`update public.orders set created_at = now() - interval '1 hour' where id = $1`, [nonMemberRush])
    const queue = await db.sql(`select order_id from public.dispatch_queue()`)
    expect(queue.map((q) => q.order_id)).toEqual([memberStandard, nonMemberRush])
  })
})

describe('driver eligibility', () => {
  it('offers to the nearest eligible drivers within the radius, in distance order, in batches', async () => {
    const c = await customer(false)
    const far = await db.driver(north(7.5), STORE.lng, { name: 'Far' })
    const near = await db.driver(north(1), STORE.lng, { name: 'Near' })
    const mid = await db.driver(north(4), STORE.lng, { name: 'Mid' })
    const outside = await db.driver(north(12), STORE.lng, { name: 'Outside' })
    const nearest4th = await db.driver(north(6), STORE.lng, { name: 'Fourth' })
    const o = await db.paidOrder(c.id, store, c.addr, product)
    const offers = await db.offersFor(o)
    const byDistance = [...offers].sort((a, b) => Number(a.distance_km) - Number(b.distance_km)).map((f) => f.driver_id)
    expect(byDistance).toEqual([near, mid, nearest4th]) // batch size 3, nearest first
    expect(offers.map((f) => f.driver_id)).not.toContain(far)
    expect(offers.map((f) => f.driver_id)).not.toContain(outside)
    expect(offers.every((f) => f.payout_estimate_cents === 600)).toBe(true)
  })

  it('excludes offline, stale-location and busy drivers', async () => {
    const c = await customer(false)
    await db.driver(north(1), STORE.lng, { online: false })
    const stale = await db.driver(north(1), STORE.lng)
    await db.sql(`update public.driver_locations set updated_at = now() - interval '10 minutes' where driver_id = $1`, [stale])
    const busy = await db.driver(north(1), STORE.lng)
    const c2 = await customer(false)
    const busyOrder = await db.paidOrder(c2.id, store, c2.addr, product)
    const [bo] = await db.offersFor(busyOrder)
    expect(bo.driver_id).toBe(busy)
    await db.rpc(busy, 'accept_offer', { _offer_id: bo.id })

    const o = await db.paidOrder(c.id, store, c.addr, product)
    expect(await db.offersFor(o)).toHaveLength(0)
    expect((await db.order(o)).dispatch_note).toMatch(/No couriers within 8/)
  })

  it('expands the radius and retries when nobody is in range, up to the maximum', async () => {
    const c = await customer(false)
    const d = await db.driver(north(15), STORE.lng)
    const o = await db.paidOrder(c.id, store, c.addr, product)       // round 1 @ 8 km: nobody
    expect(Number((await db.order(o)).dispatch_radius_km)).toBe(8)
    await db.tick()                                                  // round 2 @ 12 km: nobody
    expect(Number((await db.order(o)).dispatch_radius_km)).toBe(12)
    expect(await db.offersFor(o)).toHaveLength(0)
    await db.tick()                                                  // round 3 @ 16 km: found
    expect(Number((await db.order(o)).dispatch_radius_km)).toBe(16)
    expect((await db.offersFor(o)).map((f) => f.driver_id)).toEqual([d])
  })

  it('reports honestly when nobody is available at max radius, then cancels and releases the hold', async () => {
    const c = await customer(false)
    const o = await db.paidOrder(c.id, store, c.addr, product)
    for (let i = 0; i < 6; i++) await db.tick()
    const searching = await db.order(o)
    expect(Number(searching.dispatch_radius_km)).toBe(24)
    expect(searching.dispatch_note).toMatch(/No couriers are available nearby right now/)
    await db.sql(`update public.orders set searching_since = now() - interval '2 hours' where id = $1`, [o])
    await db.tick()
    const cancelled = await db.order(o)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.payment_status).toBe('release_pending')
    expect(cancelled.cancel_reason).toMatch(/not charged/)
  })

  it('expires unanswered offers and re-dispatches', async () => {
    const c = await customer(false)
    const d1 = await db.driver(north(1), STORE.lng)
    await db.setSettings({ dispatch_batch_size: 1 })
    const d2 = await db.driver(north(2), STORE.lng)
    const o = await db.paidOrder(c.id, store, c.addr, product)
    expect((await db.offersFor(o)).map((f) => f.driver_id)).toEqual([d1])
    await db.sql(`update public.order_offers set expires_at = now() - interval '1 second' where order_id = $1`, [o])
    await db.tick()
    const offers = await db.offersFor(o)
    expect(offers.map((f) => [f.driver_id, f.status])).toEqual([[d1, 'expired'], [d2, 'offered']])
    // Accepting an expired offer fails.
    await expectError(db.rpc(d1, 'accept_offer', { _offer_id: offers[0].id }), /expired/)
  })
})

describe('acceptance', () => {
  it('exactly one of two drivers accepting simultaneously wins', async () => {
    const c = await customer(false)
    const d1 = await db.driver(north(1), STORE.lng)
    const d2 = await db.driver(north(1.5), STORE.lng)
    const o = await db.paidOrder(c.id, store, c.addr, product)
    const offers = await db.offersFor(o)
    expect(offers).toHaveLength(2)

    for (let attempt = 0; attempt < 3; attempt++) {
      // Use two separate connections that start at the same instant.
      const results = await Promise.allSettled(offers.map((f) => db.rpc(f.driver_id, 'accept_offer', { _offer_id: f.id })))
      const ok = results.filter((r) => r.status === 'fulfilled')
      if (attempt === 0) {
        expect(ok).toHaveLength(1)
        const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
        expect(rejected.reason.message).toMatch(/already accepted|taken by another courier/)
      } else {
        expect(ok).toHaveLength(0) // later retries never succeed
      }
    }
    const order = await db.order(o)
    expect(order.status).toBe('accepted')
    expect([d1, d2]).toContain(order.driver_id)
    const statuses = (await db.offersFor(o)).map((f) => f.status).sort()
    expect(statuses).toEqual(['accepted', 'withdrawn'])
  })

  it('holds under real parallel load (5 rounds, raw connections)', async () => {
    for (let round = 0; round < 5; round++) {
      const c = await customer(false)
      const drivers = [await db.driver(north(1), STORE.lng), await db.driver(north(1.1), STORE.lng),
                       await db.driver(north(1.2), STORE.lng)]
      const o = await db.paidOrder(c.id, store, c.addr, product)
      const offers = await db.offersFor(o)
      const clients = await Promise.all(offers.map(async () => {
        const cl = new pg.Client({ connectionString: adminUrl(db.name) })
        await cl.connect()
        return cl
      }))
      const results = await Promise.allSettled(offers.map(async (f, i) => {
        const cl = clients[i]
        await cl.query('begin')
        await cl.query('set local role authenticated')
        await cl.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: f.driver_id, role: 'authenticated' })])
        await cl.query('select public.accept_offer($1)', [f.id])
        await cl.query('commit')
      }))
      await Promise.all(clients.map((cl) => cl.end()))
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      const [{ n }] = await db.sql(`select count(*)::int n from public.orders where id = $1 and driver_id is not null`, [o])
      expect(n).toBe(1)
      // Free the drivers for the next round.
      await db.sql(`update public.orders set status = 'delivered', delivered_at = now() where id = $1`, [o])
      for (const d of drivers) await db.sql(`update public.driver_profiles set is_online = false where user_id = $1`, [d])
    }
  })

  it('a driver cannot hold two active deliveries', async () => {
    const d = await db.driver(north(1), STORE.lng)
    const c1 = await customer(false)
    const o1 = await db.paidOrder(c1.id, store, c1.addr, product)
    const [f1] = await db.offersFor(o1)
    await db.rpc(d, 'accept_offer', { _offer_id: f1.id })

    // Force a second offer to exist (bypassing dispatch) and try to accept it.
    const c2 = await customer(false)
    const o2 = await db.paidOrder(c2.id, store, c2.addr, product)
    const [f2] = await db.sql(`insert into public.order_offers (order_id, driver_id, round, distance_km, payout_estimate_cents, expires_at)
                               values ($1, $2, 99, 1, 600, now() + interval '1 minute') returning id`, [o2, d])
    await expectError(db.rpc(d, 'accept_offer', { _offer_id: f2.id }), /Finish your current delivery/)
    // And the database itself refuses a second active assignment.
    await expectError(db.sql(`update public.orders set driver_id = $1, status = 'accepted' where id = $2`, [d, o2]),
      /orders_one_active_per_driver/)
  })

  it('drivers cannot accept offers that belong to someone else', async () => {
    const c = await customer(false)
    const d1 = await db.driver(north(1), STORE.lng)
    const d2 = await db.driver(north(30), STORE.lng)
    const o = await db.paidOrder(c.id, store, c.addr, product)
    const [f] = await db.offersFor(o)
    expect(f.driver_id).toBe(d1)
    await expectError(db.rpc(d2, 'accept_offer', { _offer_id: f.id }), /Offer not found/)
  })

  it('offer details hide the customer name and street address until acceptance', async () => {
    const c = await customer(false)
    const d = await db.driver(north(1), STORE.lng)
    await db.paidOrder(c.id, store, c.addr, product)
    const [offer] = await db.rpc(d, 'driver_offers')
    expect(offer.dropoff_area.city).toBe('Atlanta')
    expect(JSON.stringify(offer)).not.toContain('100 Main St')
    expect(JSON.stringify(offer)).not.toContain('Test User')
  })
})
