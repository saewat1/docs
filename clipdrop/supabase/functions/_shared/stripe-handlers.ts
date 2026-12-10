/**
 * Runtime-agnostic Stripe webhook logic (used by the Deno edge function, the
 * local simulator and the tests). It never verifies signatures itself: callers
 * must pass only events whose signature was verified with the webhook secret.
 *
 * Idempotency: every event id is recorded in public.stripe_events; repeats are
 * skipped. Each svc_* function is also idempotent on its own (defense in depth).
 */

export const MEMBERSHIP_PRICE_CENTS = 499
export const MEMBERSHIP_CURRENCY = 'usd'

export interface StripeEventLike {
  id: string
  type: string
  created: number // unix seconds
  data: { object: Record<string, any> }
}

export interface HandlerDeps {
  /** Calls a public.* function with the service role. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<any>
  /** Cancels a PaymentIntent (used when an order was cancelled before the hold arrived). */
  cancelPaymentIntent?: (paymentIntentId: string) => Promise<void>
  log?: (msg: string, extra?: unknown) => void
}

export interface PriceLike {
  unit_amount: number | null
  currency: string
  recurring?: { interval: string; interval_count?: number } | null
  active?: boolean
}

/** The membership is exactly $4.99/month. Refuse to sell it at any other price. */
export function assertMembershipPrice(price: PriceLike): void {
  if (price.unit_amount !== MEMBERSHIP_PRICE_CENTS || price.currency.toLowerCase() !== MEMBERSHIP_CURRENCY
      || price.recurring?.interval !== 'month' || (price.recurring?.interval_count ?? 1) !== 1
      || price.active === false) {
    throw new Error(`Membership price misconfigured: expected an active $4.99 USD monthly price, got ` +
      `${price.unit_amount} ${price.currency} / ${price.recurring?.interval ?? 'one-time'}`)
  }
}

const toIso = (unix?: number | null) => (unix ? new Date(unix * 1000).toISOString() : null)

export type HandleResult = { handled: boolean; skipped?: 'duplicate' | 'ignored_type'; result?: unknown }

export async function processStripeEvent(event: StripeEventLike, deps: HandlerDeps): Promise<HandleResult> {
  const isNew = await deps.rpc('svc_begin_stripe_event', { _event_id: event.id, _type: event.type })
  if (!isNew) return { handled: false, skipped: 'duplicate' }
  const result = await dispatchEvent(event, deps)
  await deps.rpc('svc_finish_stripe_event', { _event_id: event.id })
  return result
}

async function dispatchEvent(event: StripeEventLike, deps: HandlerDeps): Promise<HandleResult> {
  const obj = event.data.object
  const kind: string | undefined = obj?.metadata?.kind

  switch (event.type) {
    // Manual-capture order payments: funds are held → start dispatch.
    case 'payment_intent.amount_capturable_updated': {
      if (kind !== 'order') return { handled: false, skipped: 'ignored_type' }
      const r = await deps.rpc('svc_payment_authorized', {
        _payment_intent_id: obj.id, _amount_cents: obj.amount_capturable ?? obj.amount,
      })
      if (r?.action === 'release' && deps.cancelPaymentIntent) await deps.cancelPaymentIntent(obj.id)
      return { handled: true, result: r }
    }
    case 'payment_intent.succeeded': {
      if (kind === 'tip') {
        return { handled: true, result: await deps.rpc('svc_tip_succeeded', {
          _payment_intent_id: obj.id, _amount_cents: obj.amount_received ?? obj.amount }) }
      }
      if (kind === 'order') {
        return { handled: true, result: await deps.rpc('svc_payment_captured', { _payment_intent_id: obj.id }) }
      }
      return { handled: false, skipped: 'ignored_type' }
    }
    case 'payment_intent.payment_failed': {
      const message = obj.last_payment_error?.message ?? 'Your payment was declined.'
      if (kind === 'tip') return { handled: true, result: await deps.rpc('svc_tip_failed', { _payment_intent_id: obj.id }) }
      if (kind === 'order') {
        return { handled: true, result: await deps.rpc('svc_payment_failed', { _payment_intent_id: obj.id, _message: message }) }
      }
      return { handled: false, skipped: 'ignored_type' }
    }
    case 'payment_intent.canceled': {
      if (kind !== 'order') return { handled: false, skipped: 'ignored_type' }
      return { handled: true, result: await deps.rpc('svc_payment_released', { _payment_intent_id: obj.id }) }
    }
    case 'charge.refunded': {
      if (!obj.payment_intent) return { handled: false, skipped: 'ignored_type' }
      return { handled: true, result: await deps.rpc('svc_payment_refunded', {
        _payment_intent_id: obj.payment_intent, _amount_cents: obj.amount_refunded ?? 0 }) }
    }
    case 'charge.dispute.created': {
      if (!obj.payment_intent) return { handled: false, skipped: 'ignored_type' }
      return { handled: true, result: await deps.rpc('svc_flag_dispute', {
        _payment_intent_id: obj.payment_intent, _reason: obj.reason ?? null }) }
    }
    case 'checkout.session.completed': {
      if (obj.mode !== 'subscription' || !obj.client_reference_id || !obj.customer) {
        return { handled: false, skipped: 'ignored_type' }
      }
      await deps.rpc('svc_link_stripe_customer', { _user_id: obj.client_reference_id, _stripe_customer_id: obj.customer })
      return { handled: true }
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const customerId: string = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id
      let userId: string | null = obj.metadata?.user_id ?? null
      if (!userId) userId = await deps.rpc('svc_user_for_stripe_customer', { _stripe_customer_id: customerId })
      if (!userId) {
        deps.log?.('subscription event for unknown customer', { customerId, event: event.id })
        return { handled: false, skipped: 'ignored_type' }
      }
      const item = obj.items?.data?.[0]
      const price = item?.price
      // Newer Stripe API versions put the period on the subscription item.
      const periodEnd = obj.current_period_end ?? item?.current_period_end ?? null
      return { handled: true, result: await deps.rpc('svc_upsert_subscription', {
        _user_id: userId,
        _stripe_customer_id: customerId,
        _stripe_subscription_id: obj.id,
        _status: event.type === 'customer.subscription.deleted' ? 'canceled' : obj.status,
        _price_id: price?.id ?? null,
        _unit_amount_cents: price?.unit_amount ?? null,
        _current_period_end: toIso(periodEnd),
        _cancel_at_period_end: Boolean(obj.cancel_at_period_end),
        _canceled_at: toIso(obj.canceled_at),
        _event_created: toIso(event.created),
      }) }
    }
    // Stripe Connect: a courier's Express account changed (onboarding finished, bank verified, restricted…).
    case 'account.updated': {
      return { handled: true, result: await deps.rpc('svc_connect_account_updated', connectAccountUpdate(obj, event.created)) }
    }
    case 'transfer.reversed': {
      return { handled: true, result: await deps.rpc('svc_transfer_reversed', {
        _transfer_id: obj.id, _amount_reversed_cents: obj.amount_reversed ?? obj.amount ?? 0 }) }
    }
    default:
      return { handled: false, skipped: 'ignored_type' }
  }
}

/** Maps a Stripe Account object to svc_connect_account_updated's arguments. */
export function connectAccountUpdate(account: Record<string, any>, asOfUnix: number) {
  return {
    _account_id: account.id,
    _payouts_enabled: Boolean(account.payouts_enabled),
    _details_submitted: Boolean(account.details_submitted),
    _requirements_due: (account.requirements?.currently_due?.length ?? 0) + (account.requirements?.past_due?.length ?? 0),
    _disabled_reason: account.requirements?.disabled_reason ?? null,
    _as_of: toIso(asOfUnix),
  }
}
