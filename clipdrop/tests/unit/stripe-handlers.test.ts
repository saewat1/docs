import { describe, expect, it, vi } from 'vitest'
import { assertMembershipPrice, MEMBERSHIP_PRICE_CENTS, processStripeEvent } from '../../supabase/functions/_shared/stripe-handlers'

const good = { unit_amount: 499, currency: 'usd', recurring: { interval: 'month', interval_count: 1 }, active: true }

describe('membership price guard', () => {
  it('is exactly $4.99', () => expect(MEMBERSHIP_PRICE_CENTS).toBe(499))
  it('accepts an active $4.99 USD monthly price', () => expect(() => assertMembershipPrice(good)).not.toThrow())
  it.each([
    ['wrong amount', { ...good, unit_amount: 500 }],
    ['wrong currency', { ...good, currency: 'eur' }],
    ['yearly', { ...good, recurring: { interval: 'year', interval_count: 1 } }],
    ['every 2 months', { ...good, recurring: { interval: 'month', interval_count: 2 } }],
    ['one-time', { ...good, recurring: null }],
    ['archived', { ...good, active: false }],
  ])('rejects %s', (_n, price) => expect(() => assertMembershipPrice(price as never)).toThrow(/misconfigured/))
})

describe('processStripeEvent idempotency (unit, mocked rpc)', () => {
  it('skips an event the ledger has already seen and never calls handlers', async () => {
    const rpc = vi.fn(async (fn: string) => (fn === 'svc_begin_stripe_event' ? false : null))
    const res = await processStripeEvent({ id: 'evt_1', type: 'payment_intent.succeeded', created: 1, data: { object: { id: 'pi_1', metadata: { kind: 'order' } } } } as never, { rpc })
    expect(res.skipped).toBe('duplicate')
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['svc_begin_stripe_event'])
  })
})
