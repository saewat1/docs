import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { freshDb, expectError, type TestDb } from './helpers'

let db: TestDb
let store: string
let product: string

beforeEach(async () => {
  db = await freshDb()
  store = await db.store()
  product = await db.product(store, { stock: 100 })
})
afterEach(() => db.close())

const send = (user: string, order: string, body = 'hello', clientId: string = randomUUID()) =>
  db.rpc(user, 'chat_send_message', { _order_id: order, _body: body, _client_id: clientId })

async function setup(member: boolean) {
  const customer = await db.user('barber')
  if (member) await db.member(customer)
  const addr = await db.address(customer)
  const order = await db.paidOrder(customer, store, addr, product)
  return { customer, order }
}
async function assign(order: string) {
  const driver = await db.driver(33.751, -84.39)
  await db.tick()
  const offer = (await db.offersFor(order)).find((f) => f.driver_id === driver && f.status === 'offered')
  await db.rpc(driver, 'accept_offer', { _offer_id: offer.id })
  return driver
}
async function deliver(driver: string, order: string) {
  for (const s of ['at_store', 'picked_up', 'en_route', 'delivered']) {
    await db.rpc(driver, 'update_order_status', { _order_id: order, _status: s })
  }
}

describe('chat windows', () => {
  it('non-member: closed before acceptance, open while active, read-only after delivery', async () => {
    const { customer, order } = await setup(false)
    await expectError(send(customer, order), /Chat opens when a courier accepts/)
    const driver = await assign(order)
    await send(customer, order, "I'm in chair 2")
    await send(driver, order, 'Be there in 5')
    await deliver(driver, order)
    await expectError(send(customer, order), /read-only after delivery/)
    await expectError(send(driver, order), /read-only/)
    const history = await db.rpc(customer, 'chat_list', { _order_id: order })
    expect(history.messages.map((m: any) => m.body)).toEqual(["I'm in chair 2", 'Be there in 5'])
    expect(history.access.can_send).toBe(false)
  })

  it('member: can message from creation (waiting for the courier) and keeps access after delivery', async () => {
    const { customer, order } = await setup(true)
    const early = await send(customer, order, 'Substitute if out of stock')
    expect(early.duplicate).toBe(false)
    const driver = await assign(order)
    // The assigned courier sees the message that was waiting in the thread.
    const seen = await db.rpc(driver, 'chat_list', { _order_id: order })
    expect(seen.messages.map((m: any) => m.body)).toContain('Substitute if out of stock')
    await deliver(driver, order)
    await send(customer, order, 'Thanks!')
    await send(driver, order, 'Anytime')
  })

  it('cancelled orders are read-only even for members', async () => {
    const customer = await db.user('barber')
    await db.member(customer)
    const addr = await db.address(customer)
    const o = await db.createOrder(customer, store, addr, [{ product_id: product, quantity: 1 }])
    await send(customer, o.order_id)
    await db.rpc(customer, 'cancel_order', { _order_id: o.order_id })
    await expectError(send(customer, o.order_id), /cancelled/)
  })

  it('outsiders, offered-but-unassigned drivers and other customers cannot read or send', async () => {
    const { customer, order } = await setup(true)
    await send(customer, order, 'secret gate code 1234')
    const outsider = await db.user('barber')
    const offeredDriver = await db.driver(33.7505, -84.39)
    await db.tick()
    expect((await db.offersFor(order)).some((f) => f.driver_id === offeredDriver)).toBe(true)
    for (const u of [outsider, offeredDriver]) {
      await expectError(db.rpc(u, 'chat_list', { _order_id: order }), /Order not found/)
      await expectError(send(u, order), /Order not found/)
      const rows = await db.sqlAs(u, `select body from public.chat_messages where order_id = $1`, [order])
      expect(rows).toHaveLength(0)
      const all = await db.sqlAs(u, `select body from public.chat_messages`)
      expect(all.map((r) => r.body)).not.toContain('secret gate code 1234')
    }
    // RLS lets the participant read directly too (used by realtime).
    const own = await db.sqlAs(customer, `select body from public.chat_messages where order_id = $1`, [order])
    expect(own).toHaveLength(1)
  })

  it('admins can read and send', async () => {
    const { customer, order } = await setup(false)
    const admin = await db.user('admin')
    await send(admin, order, 'Support here')
    const h = await db.rpc(customer, 'chat_list', { _order_id: order })
    expect(h.messages[0].sender_kind).toBe('admin')
  })

  it('retries with the same client id never duplicate messages', async () => {
    const { customer, order } = await setup(true)
    const id = randomUUID()
    const [a, b] = await Promise.all([send(customer, order, 'Call when outside', id), send(customer, order, 'Call when outside', id)])
    expect(a.id).toBe(b.id)
    const again = await send(customer, order, 'Call when outside', id)
    expect(again.duplicate).toBe(true)
    const h = await db.rpc(customer, 'chat_list', { _order_id: order })
    expect(h.messages).toHaveLength(1)
  })

  it('tracks unread counts and validates message bodies', async () => {
    const { customer, order } = await setup(true)
    const driver = await assign(order)
    await send(driver, order, 'Here')
    await send(driver, order, 'Outside now')
    expect((await db.rpc(customer, 'chat_list', { _order_id: order })).unread).toBe(2)
    await db.rpc(customer, 'chat_mark_read', { _order_id: order })
    expect((await db.rpc(customer, 'chat_list', { _order_id: order })).unread).toBe(0)
    await expectError(send(customer, order, '   '), /Type a message/)
    await expectError(send(customer, order, 'x'.repeat(1001)), /1000 characters/)
  })
})
