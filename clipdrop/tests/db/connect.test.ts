import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { freshDb, expectError, type TestDb } from './helpers'
import { sendPayoutTransfer, type TransferBegin } from '../../supabase/functions/_shared/payout-transfer'
import { processStripeEvent } from '../../supabase/functions/_shared/stripe-handlers'

let db: TestDb
let admin: string
beforeEach(async () => { db = await freshDb(); admin = await db.user('admin') })
afterEach(() => db.close())

/** A courier with one delivered order (so they have unpaid earnings). */
async function courierWithEarnings() {
  const store = await db.store()
  const product = await db.product(store, { stock: 10 })
  const customer = await db.user('barber')
  const addr = await db.address(customer)
  const order = await db.paidOrder(customer, store, addr, product)
  const driver = await db.driver(33.751, -84.39)
  await db.tick()
  const offer = (await db.offersFor(order)).find((f) => f.driver_id === driver)
  await db.rpc(driver, 'accept_offer', { _offer_id: offer.id })
  for (const s of ['at_store', 'picked_up', 'en_route', 'delivered']) {
    await db.rpc(driver, 'update_order_status', { _order_id: order, _status: s })
  }
  return driver
}

const stripeEvent = (type: string, object: Record<string, unknown>, created = Math.floor(Date.now() / 1000)) =>
  processStripeEvent({ id: `evt_${Math.random().toString(36).slice(2)}`, type, created, data: { object } },
                     { rpc: (fn, args) => db.svc(fn, args) })

async function connectReady(driver: string, account = `acct_${driver.replace(/-/g, '').slice(0, 12)}`) {
  await db.svc('svc_link_connect_account', { _user_id: driver, _account_id: account })
  await stripeEvent('account.updated', { id: account, payouts_enabled: true, details_submitted: true, requirements: { currently_due: [] } })
  return account
}

const transfers: { params: any; key: string }[] = []
const deps = (asUser: string, opts: { fail?: Error; existing?: string } = {}) => ({
  begin: (id: string) => db.rpc<TransferBegin>(asUser, 'admin_begin_stripe_transfer', { _payout_id: id }),
  rpc: (fn: string, args: Record<string, unknown>) => db.svc(fn, args),
  findExisting: async () => (opts.existing ? { id: opts.existing } : null),
  createTransfer: async (params: any, key: string) => {
    if (opts.fail) throw opts.fail
    transfers.push({ params, key })
    return { id: `tr_${transfers.length}` }
  },
})
beforeEach(() => { transfers.length = 0 })

describe('Stripe Connect onboarding state', () => {
  it('couriers cannot pick Stripe payouts themselves; it follows the Stripe account', async () => {
    const driver = await db.driver(33.75, -84.39)
    await db.rpc(driver, 'driver_onboard', { _profile: { full_name: 'Dee Driver', phone: '404-555-0100', vehicle_type: 'car',
      payout_method: 'stripe_connect', payout_email: 'd@example.com', service_area: 'Atlanta' } })
    const method = async () => (await db.sql('select payout_method from public.driver_profiles where user_id = $1', [driver]))[0].payout_method
    expect(await method()).toBe('manual')
    await expectError(db.sqlAs(driver, `update public.driver_profiles set stripe_payouts_enabled = true where user_id = $1`, [driver]), /permission denied/)
    expect(await db.rpc(driver, 'driver_connect_status')).toMatchObject({ has_account: false, payouts_enabled: false })

    const account = await db.svc('svc_link_connect_account', { _user_id: driver, _account_id: 'acct_test123' }).then(() => 'acct_test123')
    await stripeEvent('account.updated', { id: account, payouts_enabled: false, details_submitted: true,
      requirements: { currently_due: ['external_account'], past_due: [] } })
    expect(await db.rpc(driver, 'driver_connect_status')).toMatchObject({ has_account: true, payouts_enabled: false, requirements_due: 1 })
    expect(await method()).toBe('manual')

    await stripeEvent('account.updated', { id: account, payouts_enabled: true, details_submitted: true, requirements: { currently_due: [] } })
    expect(await method()).toBe('stripe_connect')
    // A late, older webhook must not undo the newer state.
    await stripeEvent('account.updated', { id: account, payouts_enabled: false }, Math.floor(Date.now() / 1000) - 3600)
    expect(await method()).toBe('stripe_connect')
    const [n] = await db.sql(`select title from public.notifications where user_id = $1 and title = 'Stripe payouts ready'`, [driver])
    expect(n).toBeTruthy()
  })

  it('a courier keeps one Stripe account; only couriers and the server touch it', async () => {
    const driver = await db.driver(33.75, -84.39)
    const barber = await db.user('barber')
    await db.svc('svc_link_connect_account', { _user_id: driver, _account_id: 'acct_first' })
    await expectError(db.svc('svc_link_connect_account', { _user_id: driver, _account_id: 'acct_second' }), /different Stripe account/)
    await expectError(db.rpc(barber, 'driver_connect_status'), /permission|courier|driver/i)
    await expectError(db.rpc(driver, 'svc_link_connect_account', { _user_id: driver, _account_id: 'acct_x' }), /permission denied/)
    await expectError(db.rpc(driver, 'admin_begin_stripe_transfer', { _payout_id: driver }), /permission|admin/i)
  })
})

describe('sending payouts through Stripe', () => {
  it('transfers the ledger amount once and marks the payout paid', async () => {
    const driver = await courierWithEarnings()
    const account = await connectReady(driver)
    const payout = await db.rpc(admin, 'admin_create_payout', { _driver_id: driver })
    const r = await sendPayoutTransfer(payout.id, deps(admin))
    expect(r.transfer_id).toBe('tr_1')
    expect(transfers).toHaveLength(1)
    expect(transfers[0]).toMatchObject({ key: `clipdrop-payout-${payout.id}`,
      params: { amount: payout.amount_cents, currency: 'usd', destination: account, transfer_group: `payout_${payout.id}` } })
    const [p] = await db.sql('select status, reference, transfer_state, method from public.payouts where id = $1', [payout.id])
    expect(p).toEqual({ status: 'paid', reference: 'tr_1', transfer_state: 'sent', method: 'stripe_connect' })
    await expectError(sendPayoutTransfer(payout.id, deps(admin)), /Only pending payouts/)
    expect(transfers).toHaveLength(1)
  })

  it('reuses a transfer Stripe already made (retry after a timeout never pays twice)', async () => {
    const driver = await courierWithEarnings()
    await connectReady(driver)
    const payout = await db.rpc(admin, 'admin_create_payout', { _driver_id: driver })
    await expectError(sendPayoutTransfer(payout.id, deps(admin, { fail: new Error('Network timeout') })), /timeout/)
    const [failed] = await db.sql('select status, transfer_state, transfer_error from public.payouts where id = $1', [payout.id])
    expect(failed).toEqual({ status: 'pending', transfer_state: 'failed', transfer_error: 'Network timeout' })
    await sendPayoutTransfer(payout.id, deps(admin, { existing: 'tr_from_stripe' }))
    expect(transfers).toHaveLength(0)
    const [p] = await db.sql('select status, stripe_transfer_id from public.payouts where id = $1', [payout.id])
    expect(p).toEqual({ status: 'paid', stripe_transfer_id: 'tr_from_stripe' })
  })

  it('refuses couriers without finished Stripe setup, and blocks double sends and manual edits mid-transfer', async () => {
    const driver = await courierWithEarnings()
    const payout = await db.rpc(admin, 'admin_create_payout', { _driver_id: driver })
    await expectError(db.rpc(admin, 'admin_begin_stripe_transfer', { _payout_id: payout.id }), /hasn't finished Stripe/)
    await connectReady(driver)
    await db.rpc(admin, 'admin_begin_stripe_transfer', { _payout_id: payout.id })
    await expectError(db.rpc(admin, 'admin_begin_stripe_transfer', { _payout_id: payout.id }), /already being sent/)
    await expectError(db.rpc(admin, 'admin_void_payout', { _payout_id: payout.id, _reason: 'oops' }), /in progress/)
    await expectError(db.rpc(admin, 'admin_mark_payout_paid', { _payout_id: payout.id, _reference: 'bank-1' }), /in progress/)
  })

  it('flags transfers reversed in Stripe for review', async () => {
    const driver = await courierWithEarnings()
    await connectReady(driver)
    const payout = await db.rpc(admin, 'admin_create_payout', { _driver_id: driver })
    await sendPayoutTransfer(payout.id, deps(admin))
    await stripeEvent('transfer.reversed', { id: 'tr_1', amount_reversed: payout.amount_cents })
    const [p] = await db.sql('select transfer_state, note from public.payouts where id = $1', [payout.id])
    expect(p.transfer_state).toBe('reversed')
    expect(p.note).toMatch(/Stripe reversed \$/)
    const ledger = await db.rpc(admin, 'admin_payout_ledger')
    expect(ledger.payouts[0]).toMatchObject({ transfer_state: 'reversed', stripe_ready: true })
    expect(ledger.drivers[0]).toMatchObject({ stripe_status: 'ready', payout_method: 'stripe_connect' })
  })
})
