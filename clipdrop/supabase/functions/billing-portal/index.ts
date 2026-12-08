// POST {} → { mode: 'stripe', url } for the Stripe customer portal (cancel, update card, invoices).
import { env, handler, json, rpc, serviceClient, userClient, HttpError } from '../_shared/http.ts'
import { stripe } from '../_shared/stripe.ts'

Deno.serve(handler(async (req) => {
  const { userId } = await userClient(req)
  const customer = await rpc<string | null>(serviceClient(), 'svc_get_stripe_customer', { _user_id: userId })
  if (!customer) throw new HttpError(404, 'No billing account yet. Start a membership first.')
  const session = await stripe().billingPortal.sessions.create({
    customer, return_url: `${env('APP_URL').replace(/\/$/, '')}/membership`,
  })
  return json(req, { mode: 'stripe', url: session.url })
}))
