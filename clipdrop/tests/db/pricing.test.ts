import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { freshDb, expectError, type TestDb } from './helpers'

let db: TestDb
let store: string
let product: string

beforeAll(async () => {
  db = await freshDb()
  await db.setSettings({ delivery_fee_cents: 399, rush_fee_cents: 599, tax_rate_bps: 890 })
  store = await db.store()
  product = await db.product(store, { price: 2000, stock: 10 })
})
afterAll(() => db.close())

describe('membership price', () => {
  it('is exactly $4.99 and cannot be changed in settings', async () => {
    const barber = await db.user('barber')
    const s = await db.rpc(barber, 'get_public_settings')
    expect(s.membership_price_cents).toBe(499)
    await expectError(db.sql(`update public.platform_settings set membership_price_cents = 599 where id`), /check constraint/)
    const admin = await db.user('admin')
    await expectError(db.rpc(admin, 'admin_update_settings', { _patch: { membership_price_cents: 599 } }), /read-only/)
  })
})

describe('pricing', () => {
  const items = () => [{ product_id: product, quantity: 2 }]

  it('charges the delivery fee to non-members (standard)', async () => {
    const barber = await db.user('barber')
    const q = await db.rpc(barber, 'quote_order', { _store_id: store, _items: items(), _speed: 'standard' })
    expect(q.subtotal_cents).toBe(4000)
    expect(q.delivery_fee_cents).toBe(399)
    expect(q.delivery_fee_waived).toBe(false)
    expect(q.rush_fee_cents).toBe(0)
    expect(q.tax_cents).toBe(356) // 4000 * 8.9% = 356
    expect(q.total_cents).toBe(4000 + 399 + 356)
    expect(q.priority_tier).toBe(4)
  })

  it('waives the delivery fee for active members but keeps the Rush fee', async () => {
    const barber = await db.user('barber')
    await db.member(barber)
    const std = await db.rpc(barber, 'quote_order', { _store_id: store, _items: items(), _speed: 'standard' })
    expect(std.delivery_fee_cents).toBe(0)
    expect(std.delivery_fee_waived).toBe(true)
    expect(std.delivery_fee_list_cents).toBe(399)
    expect(std.rush_fee_cents).toBe(0)
    expect(std.priority_tier).toBe(2)

    const rush = await db.rpc(barber, 'quote_order', { _store_id: store, _items: items(), _speed: 'rush' })
    expect(rush.delivery_fee_cents).toBe(0)
    expect(rush.rush_fee_cents).toBe(599)
    expect(rush.total_cents).toBe(4000 + 0 + 599 + 356)
    expect(rush.priority_tier).toBe(1)
  })

  it('non-member rush pays both delivery and rush fees', async () => {
    const barber = await db.user('barber')
    const q = await db.rpc(barber, 'quote_order', { _store_id: store, _items: items(), _speed: 'rush' })
    expect(q.delivery_fee_cents).toBe(399)
    expect(q.rush_fee_cents).toBe(599)
    expect(q.priority_tier).toBe(3)
  })

  it('does not grant benefits for past_due, canceled or expired memberships', async () => {
    for (const opts of [{ status: 'past_due' }, { status: 'canceled' }, { status: 'active', periodEndDays: -1 }]) {
      const barber = await db.user('barber')
      await db.member(barber, opts)
      const q = await db.rpc(barber, 'quote_order', { _store_id: store, _items: items(), _speed: 'standard' })
      expect(q.delivery_fee_cents, JSON.stringify(opts)).toBe(399)
    }
  })

  it('keeps benefits through the paid period when cancellation is scheduled', async () => {
    const barber = await db.user('barber')
    await db.member(barber, { status: 'active', cancelAtPeriodEnd: true, periodEndDays: 10 })
    const me = await db.rpc(barber, 'get_me')
    expect(me.membership.is_active).toBe(true)
    expect(me.membership.cancel_at_period_end).toBe(true)
    const q = await db.rpc(barber, 'quote_order', { _store_id: store, _items: items(), _speed: 'standard' })
    expect(q.delivery_fee_cents).toBe(0)
  })
})

describe('create_order', () => {
  it('snapshots server prices; client-supplied prices are ignored', async () => {
    const barber = await db.user('barber')
    const addr = await db.address(barber)
    const o = await db.rpc(barber, 'create_order', {
      _store_id: store, _address_id: addr, _speed: 'standard', _notes: 'chair 2',
      _items: [{ product_id: product, quantity: 1, unit_price_cents: 1, total_cents: 1 }],
      _idempotency_key: `k-${randomUUID()}`,
    })
    const order = await db.order(o.order_id)
    expect(order.subtotal_cents).toBe(2000)
    expect(order.total_cents).toBe(2000 + 399 + 178)
    const [item] = await db.sql(`select * from public.order_items where order_id = $1`, [o.order_id])
    expect(item.unit_price_cents).toBe(2000)
    expect(item.product_name).toMatch(/Product/)
  })

  it('is idempotent: retrying with the same key returns the same order and reserves stock once', async () => {
    const barber = await db.user('barber')
    const addr = await db.address(barber)
    const p = await db.product(store, { price: 500, stock: 5 })
    const args = { _store_id: store, _address_id: addr, _speed: 'standard', _notes: null,
                   _items: [{ product_id: p, quantity: 2 }], _idempotency_key: `retry-${randomUUID()}` }
    const [a, b] = await Promise.all([db.rpc(barber, 'create_order', args), db.rpc(barber, 'create_order', args)])
    expect(a.order_id).toBe(b.order_id)
    expect([a.replayed, b.replayed].sort()).toEqual([false, true])
    const [{ stock_qty }] = await db.sql(`select stock_qty from public.store_products where product_id = $1`, [p])
    expect(stock_qty).toBe(3)
    const [{ n }] = await db.sql(`select count(*)::int n from public.orders where customer_id = $1`, [barber])
    expect(n).toBe(1)
  })

  it('rejects sold-out items and does not partially reserve', async () => {
    const barber = await db.user('barber')
    const addr = await db.address(barber)
    const ok = await db.product(store, { stock: 5 })
    const out = await db.product(store, { stock: 1, name: 'Rare Blade' })
    await expectError(db.createOrder(barber, store, addr, [{ product_id: ok, quantity: 1 }, { product_id: out, quantity: 2 }]),
      /Rare Blade \(only 1 left\)/)
    const [{ stock_qty }] = await db.sql(`select stock_qty from public.store_products where product_id = $1`, [ok])
    expect(stock_qty).toBe(5)
  })

  it('rejects closed stores', async () => {
    const barber = await db.user('barber')
    const addr = await db.address(barber)
    const closed = await db.store({ open: false })
    const p = await db.product(closed)
    await expectError(db.createOrder(barber, closed, addr, [{ product_id: p, quantity: 1 }]), /closed right now/)
  })

  it("rejects another user's address", async () => {
    const a = await db.user('barber')
    const b = await db.user('barber')
    const addrB = await db.address(b)
    await expectError(db.createOrder(a, store, addrB, [{ product_id: product, quantity: 1 }]), /saved delivery address/)
  })

  it('restores stock when a customer cancels before acceptance', async () => {
    const barber = await db.user('barber')
    const addr = await db.address(barber)
    const p = await db.product(store, { stock: 4 })
    const o = await db.createOrder(barber, store, addr, [{ product_id: p, quantity: 3 }])
    await db.rpc(barber, 'cancel_order', { _order_id: o.order_id })
    const [{ stock_qty }] = await db.sql(`select stock_qty from public.store_products where product_id = $1`, [p])
    expect(stock_qty).toBe(4)
  })

  it('only barber accounts can order', async () => {
    const driver = await db.user('driver')
    await expectError(db.rpc(driver, 'quote_order', { _store_id: store, _items: [{ product_id: product, quantity: 1 }], _speed: 'standard' }),
      /requires a barber account/)
  })
})
