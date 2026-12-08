import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { freshDb, expectError, type TestDb } from './helpers'

let db: TestDb
let store: string
let product: string

beforeEach(async () => {
  db = await freshDb()
  await db.setSettings({ driver_base_pay_cents: 600, driver_rush_bonus_cents: 300, rush_fee_cents: 599 })
  store = await db.store()
  product = await db.product(store, { stock: 100 })
})
afterEach(() => db.close())

async function assigned(speed: 'standard' | 'rush' = 'standard') {
  const customer = await db.user('barber', 'Cara Customer')
  const addr = await db.address(customer)
  const driver = await db.driver(33.751, -84.39)
  const order = await db.paidOrder(customer, store, addr, product, speed)
  const [offer] = (await db.offersFor(order)).filter((f) => f.driver_id === driver)
  await db.rpc(driver, 'accept_offer', { _offer_id: offer.id })
  return { customer, driver, order }
}

describe('status transitions', () => {
  it('walks the exact lifecycle with timestamps and events', async () => {
    const { customer, driver, order } = await assigned()
    for (const s of ['at_store', 'picked_up', 'en_route', 'delivered'] as const) {
      const r = await db.rpc(driver, 'update_order_status', { _order_id: order, _status: s })
      expect(r.status).toBe(s)
    }
    const o = await db.order(order)
    for (const col of ['paid_at', 'accepted_at', 'at_store_at', 'picked_up_at', 'en_route_at', 'delivered_at']) {
      expect(o[col], col).not.toBeNull()
    }
    expect(o.payment_status).toBe('capture_pending')
    const view = await db.rpc(customer, 'get_order', { _order_id: order })
    expect(view.events.map((e: any) => e.to_status)).toEqual(
      ['pending', 'searching', 'accepted', 'at_store', 'picked_up', 'en_route', 'delivered'])
    expect(view.can_tip).toBe(true)
  })

  it('rejects skipped, backwards and repeated steps', async () => {
    const { driver, order } = await assigned()
    await expectError(db.rpc(driver, 'update_order_status', { _order_id: order, _status: 'picked_up' }), /Can't move/)
    await expectError(db.rpc(driver, 'update_order_status', { _order_id: order, _status: 'delivered' }), /Can't move/)
    await db.rpc(driver, 'update_order_status', { _order_id: order, _status: 'at_store' })
    await expectError(db.rpc(driver, 'update_order_status', { _order_id: order, _status: 'at_store' }), /Can't move/)
    await expectError(db.rpc(driver, 'update_order_status', { _order_id: order, _status: 'accepted' }), /Can't move/)
    await expectError(db.rpc(driver, 'update_order_status', { _order_id: order, _status: 'cancelled' }), /Can't move/)
  })

  it('only the assigned driver can advance a delivery', async () => {
    const { customer, order } = await assigned()
    const other = await db.driver(33.76, -84.39)
    await expectError(db.rpc(other, 'update_order_status', { _order_id: order, _status: 'at_store' }), /Only the assigned courier/)
    await expectError(db.rpc(customer, 'update_order_status', { _order_id: order, _status: 'at_store' }), /requires a driver account/)
  })

  it('records base pay (+ rush bonus) exactly once on delivery', async () => {
    const { driver, order } = await assigned('rush')
    for (const s of ['at_store', 'picked_up', 'en_route', 'delivered']) {
      await db.rpc(driver, 'update_order_status', { _order_id: order, _status: s })
    }
    await expectError(db.rpc(driver, 'update_order_status', { _order_id: order, _status: 'delivered' }), /Can't move/)
    const earnings = await db.sql(`select kind, amount_cents from public.driver_earnings where order_id = $1 order by kind`, [order])
    expect(earnings).toEqual([{ kind: 'base', amount_cents: 600 }, { kind: 'rush_bonus', amount_cents: 300 }])
    // Even a forced duplicate insert is rejected by the database.
    await expectError(db.sql(`insert into public.driver_earnings (driver_id, order_id, kind, amount_cents) values ($1, $2, 'base', 600)`,
      [driver, order]), /duplicate key/)
  })

  it('standard deliveries earn no rush bonus', async () => {
    const { driver, order } = await assigned('standard')
    for (const s of ['at_store', 'picked_up', 'en_route', 'delivered']) {
      await db.rpc(driver, 'update_order_status', { _order_id: order, _status: s })
    }
    const earnings = await db.sql(`select kind, amount_cents from public.driver_earnings where order_id = $1`, [order])
    expect(earnings).toEqual([{ kind: 'base', amount_cents: 600 }])
  })
})

describe('cancellation rules', () => {
  it('customers can cancel while pending/searching but not after acceptance', async () => {
    const { customer, order } = await assigned()
    await expectError(db.rpc(customer, 'cancel_order', { _order_id: order }), /already on this order/)

    const c2 = await db.user('barber')
    const addr = await db.address(c2)
    const o2 = await db.createOrder(c2, store, addr, [{ product_id: product, quantity: 1 }])
    const r = await db.rpc(c2, 'cancel_order', { _order_id: o2.order_id })
    expect(r.status).toBe('cancelled')
    expect(r.payment_status).toBe('unpaid')
    await expectError(db.rpc(c2, 'cancel_order', { _order_id: o2.order_id }), /already on this order|can no longer/)
  })

  it('cancelling an authorized order queues the hold for release', async () => {
    const c = await db.user('barber')
    const addr = await db.address(c)
    const o = await db.paidOrder(c, store, addr, product)
    await db.rpc(c, 'cancel_order', { _order_id: o, _reason: 'Found it locally' })
    const jobs = await db.svc('svc_payment_jobs')
    expect(jobs.find((j: any) => j.order_id === o)?.action).toBe('release')
  })

  it('admins can intervene with audited actions; non-admins cannot', async () => {
    const { customer, driver, order } = await assigned()
    const admin = await db.user('admin')
    await expectError(db.rpc(customer, 'admin_advance_order', { _order_id: order, _reason: 'x' }), /requires an admin account/)
    await expectError(db.rpc(admin, 'admin_advance_order', { _order_id: order, _reason: '' }), /reason/)
    const adv = await db.rpc(admin, 'admin_advance_order', { _order_id: order, _reason: 'Courier phone died' })
    expect(adv.status).toBe('at_store')
    const re = await db.rpc(admin, 'admin_reassign_order', { _order_id: order, _reason: 'Courier unavailable' })
    expect(re.status).toBe('searching')
    expect((await db.order(order)).driver_id).toBeNull()
    await db.rpc(admin, 'admin_cancel_order', { _order_id: order, _reason: 'Customer called support' })
    const audit = await db.sql(`select action from public.audit_log where entity_id = $1 order by id`, [order])
    expect(audit.map((a) => a.action)).toEqual(['order.advance', 'order.reassign', 'order.cancel'])
    expect(driver).toBeTruthy()
  })

  it('abandoned unpaid checkouts are cancelled by the scheduler and restocked', async () => {
    const c = await db.user('barber')
    const addr = await db.address(c)
    const p = await db.product(store, { stock: 3 })
    const o = await db.createOrder(c, store, addr, [{ product_id: p, quantity: 3 }])
    await db.sql(`update public.orders set created_at = now() - interval '2 hours' where id = $1`, [o.order_id])
    await db.svc('dispatch_tick')
    expect((await db.order(o.order_id)).status).toBe('cancelled')
    const [{ stock_qty }] = await db.sql(`select stock_qty from public.store_products where product_id = $1`, [p])
    expect(stock_qty).toBe(3)
  })
})

describe('tracking visibility', () => {
  it('customer sees driver location + estimated ETA only while the delivery is active', async () => {
    const { customer, driver, order } = await assigned()
    let v = await db.rpc(customer, 'get_order', { _order_id: order })
    expect(v.driver_location.lat).toBeCloseTo(33.751)
    expect(v.eta.estimated).toBe(true)
    expect(v.eta.minutes).toBeGreaterThan(0)
    expect(v.driver.phone).toBeTruthy()
    for (const s of ['at_store', 'picked_up', 'en_route', 'delivered']) {
      await db.rpc(driver, 'update_order_status', { _order_id: order, _status: s })
    }
    v = await db.rpc(customer, 'get_order', { _order_id: order })
    expect(v.driver_location).toBeNull()
    expect(v.driver.phone).toBeNull()
    const rows = await db.sqlAs(customer, `select * from public.driver_locations where driver_id = $1`, [driver])
    expect(rows).toHaveLength(0)
  })

  it('flags stale locations', async () => {
    const { customer, driver, order } = await assigned()
    await db.sql(`update public.driver_locations set updated_at = now() - interval '10 minutes' where driver_id = $1`, [driver])
    const v = await db.rpc(customer, 'get_order', { _order_id: order })
    expect(v.driver_location.stale).toBe(true)
    expect(v.eta.location_stale).toBe(true)
  })
})
