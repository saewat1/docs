import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, type TestDb } from './helpers'

// Pins the owner's pricing decision (migration 20261210000100_owner_pricing.sql).
let db: TestDb
beforeAll(async () => { db = await freshDb() })
afterAll(() => db.close())

describe('owner pricing', () => {
  it('ships the chosen fees, courier pay and tax, not demo defaults', async () => {
    const [s] = await db.sql(`select * from public.platform_settings where id`)
    expect(s).toMatchObject({
      delivery_fee_cents: 499, rush_fee_cents: 699, tax_rate_bps: 890,
      driver_base_pay_cents: 700, driver_rush_bonus_cents: 300,
      membership_price_cents: 499, values_are_demo_defaults: false,
    })
  })

  it('prices a member Rush order with the fee waived and Rush kept', async () => {
    const store = await db.store()
    const product = await db.product(store, { price: 2000, stock: 5 })
    const member = await db.user('barber')
    await db.member(member)
    const q = await db.rpc<any>(member, 'quote_order', { _store_id: store, _items: [{ product_id: product, quantity: 1 }], _speed: 'rush' })
    expect(q.delivery_fee_cents).toBe(0)
    expect(q.delivery_fee_list_cents).toBe(499)
    expect(q.rush_fee_cents).toBe(699)
    expect(q.total_cents).toBe(2000 + 699 + 178) // 8.9% of $20.00 = $1.78
  })
})
