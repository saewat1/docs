import Stripe from 'npm:stripe@17'
import { env, rpc } from './http.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export function stripe(): Stripe {
  return new Stripe(env('STRIPE_SECRET_KEY'), {
    apiVersion: '2024-06-20',
    httpClient: Stripe.createFetchHttpClient(),
  })
}

export const cryptoProvider = Stripe.createSubtleCryptoProvider()

/** Returns the user's Stripe customer id, creating and linking one exactly once. */
export async function ensureCustomer(s: Stripe, svc: SupabaseClient, userId: string, email?: string): Promise<string> {
  const existing = await rpc<string | null>(svc, 'svc_get_stripe_customer', { _user_id: userId })
  if (existing) return existing
  const customer = await s.customers.create({ email, metadata: { user_id: userId } },
                                            { idempotencyKey: `clipdrop-customer-${userId}` })
  await rpc(svc, 'svc_link_stripe_customer', { _user_id: userId, _stripe_customer_id: customer.id })
  return customer.id
}

/** Lets PaymentElement show and save cards for returning customers. */
export async function customerSessionSecret(s: Stripe, customer: string): Promise<string | null> {
  try {
    const cs = await s.customerSessions.create({
      customer,
      components: { payment_element: { enabled: true, features: {
        payment_method_redisplay: 'enabled', payment_method_save: 'enabled', payment_method_remove: 'enabled',
      } } },
    })
    return cs.client_secret
  } catch (e) {
    console.warn('customer session unavailable', e)
    return null
  }
}
