import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, expectError, type TestDb } from './helpers'

let db: TestDb
let store: string
let product: string
let alice: string, bob: string, driver: string, admin: string, aliceOrder: string

beforeAll(async () => {
  db = await freshDb()
  store = await db.store()
  product = await db.product(store, { stock: 100 })
  alice = await db.user('barber', 'Alice A')
  bob = await db.user('barber', 'Bob B')
  admin = await db.user('admin')
  const addr = await db.address(alice)
  driver = await db.driver(33.751, -84.39)
  aliceOrder = await db.paidOrder(alice, store, addr, product)
})
afterAll(() => db.close())

describe('signup roles', () => {
  it('self-selected "admin" (or anything unknown) never grants admin', async () => {
    for (const requested of ['admin', 'ADMIN', 'superuser']) {
      const [{ id }] = await db.sql(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
        [`${requested}-${Math.random()}@example.com`, JSON.stringify({ signup_role: requested })])
      const roles = await db.sql(`select role from public.user_roles where user_id = $1`, [id])
      expect(roles.map((r) => r.role)).toEqual(['barber'])
    }
  })

  it('a driver signup is only a driver', async () => {
    const me = await db.rpc(driver, 'get_me')
    expect(me.roles).toEqual(['driver'])
    await expectError(db.rpc(driver, 'admin_overview'), /requires an admin account/)
  })

  it('admins cannot grant admin from the app', async () => {
    await expectError(db.rpc(admin, 'admin_set_role', { _user_id: bob, _role: 'admin', _enabled: true }), /managed outside/)
  })

  it('users cannot write roles, subscriptions or settings directly', async () => {
    await expectError(db.sqlAs(bob, `insert into public.user_roles (user_id, role) values ($1, 'admin')`, [bob]), /permission denied/)
    await expectError(db.sqlAs(bob, `update public.subscriptions set status = 'active'`), /permission denied/)
    await expectError(db.sqlAs(bob, `insert into public.subscriptions (user_id, stripe_customer_id, stripe_subscription_id, status, last_event_at)
                                     values ($1, 'c', 's', 'active', now())`, [bob]), /permission denied/)
    await expectError(db.sqlAs(bob, `update public.platform_settings set delivery_fee_cents = 0`), /permission denied/)
    await expectError(db.sqlAs(bob, `update public.orders set total_cents = 1`), /permission denied/)
  })
})

describe('cross-user isolation', () => {
  it("customers cannot see other customers' orders, addresses or payments", async () => {
    await expectError(db.rpc(bob, 'get_order', { _order_id: aliceOrder }), /Order not found/)
    expect(await db.sqlAs(bob, `select * from public.orders`)).toHaveLength(0)
    expect(await db.sqlAs(bob, `select * from public.addresses`)).toHaveLength(0)
    expect(await db.sqlAs(bob, `select * from public.payments`)).toHaveLength(0)
    expect(await db.sqlAs(bob, `select * from public.order_items`)).toHaveLength(0)
    expect(await db.sqlAs(bob, `select * from public.profiles`)).toHaveLength(1) // only own
    expect(await db.rpc(bob, 'my_orders')).toEqual([])
    await expectError(db.rpc(bob, 'cancel_order', { _order_id: aliceOrder }), /Order not found/)
    await expectError(db.rpc(bob, 'reorder_items', { _order_id: aliceOrder }), /Order not found/)
  })

  it('drivers see only their own offers and nothing of unassigned orders', async () => {
    const other = await db.driver(33.9, -84.39)
    expect(await db.sqlAs(other, `select * from public.order_offers`)).toHaveLength(0)
    expect(await db.sqlAs(other, `select * from public.orders`)).toHaveLength(0)
    await expectError(db.rpc(other, 'get_order', { _order_id: aliceOrder }), /Order not found/)
    // The offered (not yet assigned) driver cannot open the full order either.
    await expectError(db.rpc(driver, 'get_order', { _order_id: aliceOrder }), /Order not found/)
    expect(await db.sqlAs(driver, `select * from public.order_offers`)).toHaveLength(1)
  })

  it('driver locations are hidden from unrelated customers and drivers', async () => {
    expect(await db.sqlAs(bob, `select * from public.driver_locations`)).toHaveLength(0)
    const other = await db.driver(33.9, -84.39)
    expect((await db.sqlAs(other, `select driver_id from public.driver_locations`)).map((r) => r.driver_id)).toEqual([other])
    expect(await db.sqlAs(admin, `select * from public.driver_locations`)).not.toHaveLength(0)
  })

  it('stripe events and other users\' notifications are invisible', async () => {
    await expectError(db.sqlAs(bob, `select * from public.stripe_events`), /permission denied/)
    expect(await db.sqlAs(bob, `select * from public.notifications where user_id <> $1`, [bob])).toHaveLength(0)
  })
})

describe('function grants', () => {
  it('service-only functions are not callable by signed-in users', async () => {
    for (const [fn, args] of [
      ['svc_payment_authorized', { _payment_intent_id: 'x', _amount_cents: 1 }],
      ['svc_upsert_subscription', { _user_id: bob, _stripe_customer_id: 'c', _stripe_subscription_id: 's', _status: 'active',
        _price_id: null, _unit_amount_cents: 499, _current_period_end: null, _cancel_at_period_end: false,
        _canceled_at: null, _event_created: new Date().toISOString() }],
      ['svc_tip_succeeded', { _payment_intent_id: 'x', _amount_cents: 100 }],
      ['dispatch_tick', {}],
      ['price_items', { _store_id: store, _items: [], _speed: 'standard', _customer: alice, _reserve: true }],
      ['cancel_order_internal', { _order_id: aliceOrder, _actor: bob, _actor_kind: 'admin', _reason: 'x' }],
      ['notify_user', { _user: bob, _kind: 'x', _title: 'x', _body: 'x', _order: null, _link: null }],
      ['eligible_drivers', { _order_id: aliceOrder, _radius_km: 100 }],
    ] as const) {
      await expectError(db.rpc(bob, fn, args as Record<string, unknown>), /permission denied|Could not find/)
    }
  })

  it('anonymous callers can do nothing', async () => {
    await expectError(db.anon('get_me'), /permission denied/)
    await expectError(db.anon('list_stores'), /permission denied/)
    await expectError(db.anon('create_order', { _store_id: store, _address_id: store, _speed: 'rush', _items: [],
      _notes: null, _idempotency_key: 'abcdefgh-1' }), /permission denied/)
    await expectError(db.anon('admin_overview'), /permission denied/)
  })

  it('every public function is either explicitly granted or service-only', async () => {
    const leaks = await db.sql(`
      select p.proname from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and (has_function_privilege('anon', p.oid, 'execute')
             or (has_function_privilege('authenticated', p.oid, 'execute')
                 and (p.proname like 'svc\\_%' or p.proname in ('dispatch_tick', 'price_items', 'cancel_order_internal',
                      'apply_status', 'notify_user', 'audit', 'log_order_event', 'chat_access', 'eligible_drivers'))))`)
    expect(leaks).toEqual([])
  })

  it('RLS is enabled on every application table', async () => {
    const off = await db.sql(`select relname from pg_class where relnamespace = 'public'::regnamespace
                              and relkind = 'r' and not relrowsecurity`)
    expect(off).toEqual([])
  })
})
