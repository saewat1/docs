import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { freshDb, expectError, type TestDb } from './helpers'
import type { StripeEventLike } from '../../supabase/functions/_shared/stripe-handlers'

let db: TestDb
let store: string
let product: string

beforeEach(async () => {
  db = await freshDb()
  await db.setSettings({ driver_base_pay_cents: 600, driver_rush_bonus_cents: 300 })
  store = await db.store()
  product = await db.product(store, { stock: 100, price: 2500 })
})
afterEach(() => db.close())

const now = () => Math.floor(Date.now() / 1000)
const evt = (type: string, object: Record<string, unknown>, created = now()): StripeEventLike =>
  ({ id: `evt_${randomUUID().slice(0, 12)}`, type, created, data: { object } })

async function deliveredOrder() {
  const customer = await db.user('barber')
  const addr = await db.address(customer)
  const driver = await db.driver(33.751, -84.39)
  const order = await db.paidOrder(customer, store, addr, product)
  const [offer] = await db.offersFor(order)
  await db.rpc(driver, 'accept_offer', { _offer_id: offer.id })
  for (const s of ['at_store', 'picked_up', 'en_route', 'delivered']) {
    await db.rpc(driver, 'update_order_status', { _order_id: order, _status: s })
  }
  return { customer, driver, order }
}

describe('order payment webhooks', () => {
  it('authorization starts dispatch once, even when Stripe retries the event', async () => {
    const customer = await db.user('barber')
    const addr = await db.address(customer)
    const o = await db.createOrder(customer, store, addr, [{ product_id: product, quantity: 1 }])
    const pi = `pi_${randomUUID().slice(0, 10)}`
    await db.svc('svc_attach_order_payment_intent', { _order_id: o.order_id, _payment_intent_id: pi, _amount_cents: o.total_cents })
    const e = evt('payment_intent.amount_capturable_updated', { id: pi, amount: o.total_cents, amount_capturable: o.total_cents, metadata: { kind: 'order' } })
    const first = await db.stripe(e)
    const second = await db.stripe(e)
    expect(first.handled).toBe(true)
    expect(second.skipped).toBe('duplicate')
    // A *different* event id for the same state change is also harmless.
    const third = await db.stripe({ ...e, id: `evt_${randomUUID()}` })
    expect((third.result as any).duplicate).toBe(true)
    const events = await db.sql(`select to_status from public.order_status_events where order_id = $1`, [o.order_id])
    expect(events.filter((x) => x.to_status === 'searching')).toHaveLength(1)
    expect((await db.order(o.order_id)).status).toBe('searching')
  })

  it('rejects attaching a PaymentIntent for the wrong amount', async () => {
    const customer = await db.user('barber')
    const addr = await db.address(customer)
    const o = await db.createOrder(customer, store, addr, [{ product_id: product, quantity: 1 }])
    await expectError(db.svc('svc_attach_order_payment_intent', { _order_id: o.order_id, _payment_intent_id: 'pi_x', _amount_cents: 1 }),
      /amount mismatch/)
  })

  it('failed payments keep the order pending and tell the customer honestly', async () => {
    const customer = await db.user('barber')
    const addr = await db.address(customer)
    const o = await db.createOrder(customer, store, addr, [{ product_id: product, quantity: 1 }])
    const pi = `pi_${randomUUID().slice(0, 10)}`
    await db.svc('svc_attach_order_payment_intent', { _order_id: o.order_id, _payment_intent_id: pi, _amount_cents: o.total_cents })
    await db.stripe(evt('payment_intent.payment_failed', { id: pi, metadata: { kind: 'order' },
      last_payment_error: { message: 'Your card was declined.' } }))
    const order = await db.order(o.order_id)
    expect(order.status).toBe('pending')
    expect(order.payment_status).toBe('failed')
    expect(order.payment_error).toBe('Your card was declined.')
    // The customer can retry with the same order.
    const again = await db.rpc(customer, 'get_order_for_payment', { _order_id: o.order_id })
    expect(again.stripe_payment_intent_id).toBe(pi)
  })

  it('an authorization arriving after cancellation asks for the hold to be released', async () => {
    const customer = await db.user('barber')
    const addr = await db.address(customer)
    const o = await db.createOrder(customer, store, addr, [{ product_id: product, quantity: 1 }])
    const pi = `pi_${randomUUID().slice(0, 10)}`
    await db.svc('svc_attach_order_payment_intent', { _order_id: o.order_id, _payment_intent_id: pi, _amount_cents: o.total_cents })
    await db.rpc(customer, 'cancel_order', { _order_id: o.order_id })
    const cancelled: string[] = []
    const r = await (await import('../../supabase/functions/_shared/stripe-handlers')).processStripeEvent(
      evt('payment_intent.amount_capturable_updated', { id: pi, amount_capturable: o.total_cents, metadata: { kind: 'order' } }),
      { rpc: (fn, a) => db.svc(fn, a), cancelPaymentIntent: async (id) => { cancelled.push(id) } })
    expect((r.result as any).action).toBe('release')
    expect(cancelled).toEqual([pi])
    await db.stripe(evt('payment_intent.canceled', { id: pi, metadata: { kind: 'order' } }))
    expect((await db.order(o.order_id)).payment_status).toBe('released')
  })

  it('capture after delivery is recorded once', async () => {
    const { order } = await deliveredOrder()
    const [job] = await db.svc('svc_payment_jobs')
    expect(job).toMatchObject({ order_id: order, action: 'capture' })
    const e = evt('payment_intent.succeeded', { id: job.payment_intent_id, amount_received: job.amount_cents, metadata: { kind: 'order' } })
    await db.stripe(e)
    await db.stripe(e)
    expect((await db.order(order)).payment_status).toBe('captured')
    expect(await db.svc('svc_payment_jobs')).toEqual([])
  })
})

describe('tips', () => {
  it('credits 100% of a confirmed tip to the courier exactly once', async () => {
    const { customer, driver, order } = await deliveredOrder()
    const prep = await db.rpc(customer, 'prepare_tip', { _order_id: order, _amount_cents: 500 })
    const pi = `pi_tip_${randomUUID().slice(0, 8)}`
    await db.svc('svc_attach_tip_payment_intent', { _tip_id: prep.tip_id, _payment_intent_id: pi, _amount_cents: 500 })
    // Nothing is credited before payment is confirmed.
    expect(await db.sql(`select * from public.driver_earnings where order_id = $1 and kind = 'tip'`, [order])).toHaveLength(0)

    const e = evt('payment_intent.succeeded', { id: pi, amount: 500, amount_received: 500, metadata: { kind: 'tip' } })
    await db.stripe(e)
    await db.stripe(e)                                         // Stripe retry
    await db.stripe({ ...e, id: `evt_${randomUUID()}` })       // duplicate delivery with new id
    const tips = await db.sql(`select amount_cents from public.driver_earnings where order_id = $1 and kind = 'tip'`, [order])
    expect(tips).toEqual([{ amount_cents: 500 }])
    const summary = await db.rpc(driver, 'driver_earnings_summary')
    expect(summary.tips_cents).toBe(500)
    expect(summary.all_time_cents).toBe(600 + 500)
    await expectError(db.rpc(customer, 'prepare_tip', { _order_id: order, _amount_cents: 200 }), /already tipped/)
  })

  it('supports the preset and custom amounts within limits', async () => {
    const { customer, order } = await deliveredOrder()
    for (const cents of [200, 500, 1000, 1500, 737]) {
      const r = await db.rpc(customer, 'prepare_tip', { _order_id: order, _amount_cents: cents })
      expect(r.amount_cents).toBe(cents)
    }
    await expectError(db.rpc(customer, 'prepare_tip', { _order_id: order, _amount_cents: 50 }), /between \$1 and \$200/)
    await expectError(db.rpc(customer, 'prepare_tip', { _order_id: order, _amount_cents: 20001 }), /between \$1 and \$200/)
  })

  it('cannot tip before delivery or on someone else\'s order', async () => {
    const customer = await db.user('barber')
    const addr = await db.address(customer)
    const o = await db.paidOrder(customer, store, addr, product)
    await expectError(db.rpc(customer, 'prepare_tip', { _order_id: o, _amount_cents: 500 }), /once your order is delivered/)
    const { order } = await deliveredOrder()
    await expectError(db.rpc(customer, 'prepare_tip', { _order_id: order, _amount_cents: 500 }), /Order not found/)
  })

  it('failed tip payments credit nothing', async () => {
    const { customer, order } = await deliveredOrder()
    const prep = await db.rpc(customer, 'prepare_tip', { _order_id: order, _amount_cents: 1000 })
    const pi = `pi_tip_${randomUUID().slice(0, 8)}`
    await db.svc('svc_attach_tip_payment_intent', { _tip_id: prep.tip_id, _payment_intent_id: pi, _amount_cents: 1000 })
    await db.stripe(evt('payment_intent.payment_failed', { id: pi, metadata: { kind: 'tip' } }))
    expect(await db.sql(`select * from public.driver_earnings where order_id = $1 and kind = 'tip'`, [order])).toHaveLength(0)
    expect((await db.sql(`select status from public.tips where order_id = $1`, [order]))[0].status).toBe('failed')
  })
})

describe('subscription webhooks', () => {
  const sub = (userId: string, status: string, extra: Record<string, unknown> = {}) => ({
    id: `sub_${userId.slice(0, 6)}`, customer: `cus_${userId.slice(0, 6)}`, status, metadata: { user_id: userId },
    cancel_at_period_end: false, canceled_at: null,
    items: { data: [{ price: { id: 'price_member', unit_amount: 499 }, current_period_end: now() + 30 * 86400 }] },
    ...extra,
  })

  it('activates, schedules cancellation, then ends benefits from verified events', async () => {
    const user = await db.user('barber')
    await db.stripe(evt('customer.subscription.created', sub(user, 'active'), now() - 30))
    let me = await db.rpc(user, 'get_me')
    expect(me.membership).toMatchObject({ is_active: true, status: 'active', price_cents: 499 })

    await db.stripe(evt('customer.subscription.updated', sub(user, 'active', { cancel_at_period_end: true }), now() - 20))
    me = await db.rpc(user, 'get_me')
    expect(me.membership).toMatchObject({ is_active: true, cancel_at_period_end: true })

    await db.stripe(evt('customer.subscription.deleted', sub(user, 'canceled'), now() - 10))
    me = await db.rpc(user, 'get_me')
    expect(me.membership.is_active).toBe(false)
  })

  it('ignores out-of-order (older) events and duplicates', async () => {
    const user = await db.user('barber')
    const created = evt('customer.subscription.created', sub(user, 'active'), now() - 100)
    const deleted = evt('customer.subscription.deleted', sub(user, 'canceled'), now() - 10)
    await db.stripe(deleted)
    await db.stripe(created)   // arrives late — must not resurrect the membership
    await db.stripe(created)
    const [row] = await db.sql(`select status from public.subscriptions where user_id = $1`, [user])
    expect(row.status).toBe('canceled')
    const [{ n }] = await db.sql(`select count(*)::int n from public.stripe_events`)
    expect(n).toBe(2)
  })

  it('past_due does not grant benefits', async () => {
    const user = await db.user('barber')
    await db.stripe(evt('customer.subscription.updated', sub(user, 'past_due')))
    expect((await db.rpc(user, 'get_me')).membership.is_active).toBe(false)
  })
})

describe('payout ledger', () => {
  it('bundles unpaid earnings once and marks them paid with an audit trail', async () => {
    const { driver } = await deliveredOrder()
    const admin = await db.user('admin')
    const p = await db.rpc(admin, 'admin_create_payout', { _driver_id: driver })
    expect(p.amount_cents).toBe(600)
    await expectError(db.rpc(admin, 'admin_create_payout', { _driver_id: driver }), /no unpaid earnings/)
    await db.rpc(admin, 'admin_mark_payout_paid', { _payout_id: p.id, _reference: 'ACH-2291' })
    await expectError(db.rpc(admin, 'admin_mark_payout_paid', { _payout_id: p.id, _reference: 'ACH-2291' }), /already paid/)
    const payouts = await db.rpc(driver, 'driver_payouts')
    expect(payouts[0]).toMatchObject({ amount_cents: 600, status: 'paid', reference: 'ACH-2291' })
    const audit = await db.sql(`select action from public.audit_log order by id`)
    expect(audit.map((a) => a.action)).toEqual(['payout.create', 'payout.paid'])
    await expectError(db.rpc(driver, 'admin_create_payout', { _driver_id: driver }), /requires an admin account/)
  })
})
