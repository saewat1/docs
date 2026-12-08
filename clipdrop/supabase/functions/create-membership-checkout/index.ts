// POST {} → { mode: 'stripe', url } for Stripe Checkout (subscription, exactly $4.99/month).
import { env, handler, json, rpc, serviceClient, userClient, HttpError } from '../_shared/http.ts'
import { ensureCustomer, stripe } from '../_shared/stripe.ts'
import { assertMembershipPrice } from '../_shared/stripe-handlers.ts'

Deno.serve(handler(async (req) => {
  const { client, userId, email } = await userClient(req)
  const me = await rpc(client, 'get_me')
  if (me.membership?.is_active) throw new HttpError(409, 'You are already a Priority Member.')
  const s = stripe()
  const priceId = env('STRIPE_MEMBERSHIP_PRICE_ID')
  const price = await s.prices.retrieve(priceId)
  try {
    assertMembershipPrice(price)
  } catch (e) {
    console.error(e)
    throw new HttpError(503, 'Membership checkout is temporarily unavailable.')
  }
  const customer = await ensureCustomer(s, serviceClient(), userId, email)
  const appUrl = env('APP_URL').replace(/\/$/, '')
  const session = await s.checkout.sessions.create({
    mode: 'subscription',
    customer,
    client_reference_id: userId,
    line_items: [{ price: priceId, quantity: 1 }],
    subscription_data: { metadata: { user_id: userId } },
    allow_promotion_codes: false,
    success_url: `${appUrl}/membership?checkout=success`,
    cancel_url: `${appUrl}/membership?checkout=cancelled`,
  })
  return json(req, { mode: 'stripe', url: session.url })
}))
