import pg from 'pg'
import { randomUUID } from 'node:crypto'
import { adminUrl } from '../../dev/db'
import { callRpc, userCtx, serviceCtx, anonCtx } from '../../dev/pgrpc'
import { processStripeEvent, type StripeEventLike } from '../../supabase/functions/_shared/stripe-handlers'

export type Role = 'barber' | 'driver' | 'admin'
let storeSeq = 0

export class TestDb {
  constructor(public pool: pg.Pool, public name: string) {}

  rpc<T = any>(userId: string, fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return callRpc(this.pool, userCtx(userId), fn, args) as Promise<T>
  }
  svc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return callRpc(this.pool, serviceCtx, fn, args) as Promise<T>
  }
  anon<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return callRpc(this.pool, anonCtx, fn, args) as Promise<T>
  }
  /** Superuser SQL — test setup and assertions only. */
  async sql<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(text, params)).rows
  }
  /** Runs SQL as a signed-in user (role authenticated + JWT claims) to exercise RLS directly. */
  async sqlAs<T = any>(userId: string, text: string, params: unknown[] = []): Promise<T[]> {
    const c = await this.pool.connect()
    try {
      await c.query('begin')
      await c.query('set local role authenticated')
      await c.query(`select set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: userId, role: 'authenticated' })])
      const r = await c.query(text, params)
      await c.query('commit')
      return r.rows
    } catch (e) {
      await c.query('rollback')
      throw e
    } finally {
      c.release()
    }
  }

  async user(role: Role = 'barber', name = 'Test User'): Promise<string> {
    const email = `${role}-${randomUUID().slice(0, 8)}@example.com`
    const signupRole = role === 'admin' ? 'barber' : role
    const [{ id }] = await this.sql(
      `insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
      [email, JSON.stringify({ signup_role: signupRole, full_name: name })])
    if (role === 'admin') await this.sql(`insert into public.user_roles (user_id, role) values ($1, 'admin')`, [id])
    return id
  }

  async member(userId: string, opts: { status?: string; periodEndDays?: number; cancelAtPeriodEnd?: boolean } = {}) {
    const end = new Date(Date.now() + (opts.periodEndDays ?? 30) * 86400_000).toISOString()
    return this.svc('svc_upsert_subscription', {
      _user_id: userId, _stripe_customer_id: `cus_${userId.slice(0, 8)}`,
      _stripe_subscription_id: `sub_${userId.slice(0, 8)}`, _status: opts.status ?? 'active',
      _price_id: 'price_member', _unit_amount_cents: 499, _current_period_end: end,
      _cancel_at_period_end: opts.cancelAtPeriodEnd ?? false, _canceled_at: null,
      _event_created: new Date().toISOString(),
    })
  }

  async store(opts: { lat?: number; lng?: number; open?: boolean } = {}): Promise<string> {
    storeSeq++
    const [{ id }] = await this.sql(
      `insert into public.stores (name, address_line, city, state, postal_code, lat, lng, timezone)
       values ($1, '1 Test St', 'Atlanta', 'GA', '30309', $2, $3, 'UTC') returning id`,
      [`Store ${storeSeq}`, opts.lat ?? 33.75, opts.lng ?? -84.39])
    if (opts.open !== false) {
      await this.sql(`insert into public.store_hours (store_id, day_of_week, open_time, close_time)
                      select $1, d, '00:00', '24:00' from generate_series(0, 6) d`, [id])
    }
    return id
  }

  async product(storeId: string, opts: { price?: number; stock?: number; name?: string } = {}): Promise<string> {
    const [{ id }] = await this.sql(
      `insert into public.products (name, brand, category, description) values ($1, 'TestBrand', 'clippers', 'x') returning id`,
      [opts.name ?? `Product ${randomUUID().slice(0, 4)}`])
    await this.sql(`insert into public.store_products (store_id, product_id, price_cents, stock_qty) values ($1, $2, $3, $4)`,
      [storeId, id, opts.price ?? 1000, opts.stock ?? 20])
    return id
  }

  async address(userId: string, lat = 33.76, lng = -84.38): Promise<string> {
    const a = await this.rpc(userId, 'upsert_address', {
      _address: { label: 'Shop', line1: '100 Main St', city: 'Atlanta', state: 'GA', postal_code: '30309', lat, lng },
    })
    return a.id
  }

  async driver(lat: number, lng: number, opts: { online?: boolean; name?: string } = {}): Promise<string> {
    const id = await this.user('driver', opts.name ?? 'Dee Driver')
    await this.rpc(id, 'driver_onboard', { _profile: {
      full_name: opts.name ?? 'Dee Driver', phone: '404-555-0100', vehicle_type: 'car',
      payout_method: 'manual', payout_email: 'driver@example.com', service_area: 'Atlanta' } })
    await this.rpc(id, 'driver_update_location', { _lat: lat, _lng: lng })
    if (opts.online !== false) await this.rpc(id, 'driver_set_online', { _online: true })
    return id
  }

  async setSettings(patch: Record<string, unknown>) {
    const sets = Object.keys(patch).map((k, i) => `${k} = $${i + 1}`).join(', ')
    await this.sql(`update public.platform_settings set ${sets} where id`, Object.values(patch))
  }

  async createOrder(customer: string, storeId: string, addressId: string,
                    items: { product_id: string; quantity: number }[], speed: 'standard' | 'rush' = 'standard') {
    return this.rpc(customer, 'create_order', {
      _store_id: storeId, _address_id: addressId, _speed: speed, _items: items, _notes: null,
      _idempotency_key: `key-${randomUUID()}`,
    })
  }

  /** Creates an order and simulates a verified Stripe authorization (which starts dispatch). */
  async paidOrder(customer: string, storeId: string, addressId: string, productId: string,
                  speed: 'standard' | 'rush' = 'standard'): Promise<string> {
    const o = await this.createOrder(customer, storeId, addressId, [{ product_id: productId, quantity: 1 }], speed)
    const pi = `pi_test_${randomUUID().slice(0, 12)}`
    await this.svc('svc_attach_order_payment_intent', { _order_id: o.order_id, _payment_intent_id: pi, _amount_cents: o.total_cents })
    await this.svc('svc_payment_authorized', { _payment_intent_id: pi, _amount_cents: o.total_cents })
    return o.order_id
  }

  stripe(event: StripeEventLike) {
    return processStripeEvent(event, { rpc: (fn, args) => this.svc(fn, args) })
  }

  async offersFor(orderId: string) {
    return this.sql(`select * from public.order_offers where order_id = $1 order by offered_at`, [orderId])
  }
  async order(orderId: string) {
    return (await this.sql(`select * from public.orders where id = $1`, [orderId]))[0]
  }

  /** Make every pending dispatch retry due now and run the scheduler once. */
  async tick() {
    await this.sql(`update public.orders set next_dispatch_at = now() where status = 'searching' and next_dispatch_at > now()`)
    return this.svc('dispatch_tick')
  }

  async close() {
    await this.pool.end()
    const admin = new pg.Client({ connectionString: adminUrl() })
    await admin.connect()
    await admin.query(`drop database if exists "${this.name}" with (force)`)
    await admin.end()
  }
}

export async function freshDb(): Promise<TestDb> {
  const name = 'clipdrop_t_' + randomUUID().replace(/-/g, '').slice(0, 12)
  const admin = new pg.Client({ connectionString: adminUrl() })
  await admin.connect()
  await admin.query(`create database "${name}" template clipdrop_test_template`)
  await admin.end()
  return new TestDb(new pg.Pool({ connectionString: adminUrl(name), max: 12 }), name)
}

export async function expectError(p: Promise<unknown>, pattern: RegExp) {
  try {
    await p
  } catch (e) {
    const msg = (e as Error).message
    if (!pattern.test(msg)) throw new Error(`Expected error matching ${pattern}, got: ${msg}`)
    return e
  }
  throw new Error(`Expected error matching ${pattern}, but call succeeded`)
}
