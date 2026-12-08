// POST { order_id } → { mode: 'stripe', client_secret, customer_session_client_secret }
// Creates (or reuses) a manual-capture PaymentIntent for the server-calculated order total.
import { handler, json, rpc, serviceClient, userClient, HttpError } from '../_shared/http.ts'
import { customerSessionSecret, ensureCustomer, stripe } from '../_shared/stripe.ts'

Deno.serve(handler(async (req) => {
  const { client, userId, email } = await userClient(req)
  const { order_id } = await req.json()
  // Authorization + amount come from the database, never from the request body.
  const order = await rpc(client, 'get_order_for_payment', { _order_id: order_id })
  const s = stripe()
  const svc = serviceClient()
  const customer = await ensureCustomer(s, svc, userId, email ?? order.email)

  let intent
  if (order.stripe_payment_intent_id) {
    intent = await s.paymentIntents.retrieve(order.stripe_payment_intent_id)
    if (intent.amount !== order.total_cents || intent.status === 'canceled') {
      throw new HttpError(409, 'This payment can no longer be completed. Please place the order again.')
    }
  } else {
    intent = await s.paymentIntents.create({
      amount: order.total_cents,
      currency: 'usd',
      customer,
      capture_method: 'manual', // hold now, capture after delivery, release if cancelled
      automatic_payment_methods: { enabled: true }, // cards + Apple Pay / Google Pay where available
      description: `ClipDrop order #${order.order_number}`,
      metadata: { kind: 'order', order_id: order.order_id, user_id: userId },
    }, { idempotencyKey: `clipdrop-order-pi-${order.order_id}` })
    await rpc(svc, 'svc_attach_order_payment_intent', {
      _order_id: order.order_id, _payment_intent_id: intent.id, _amount_cents: intent.amount,
    })
  }
  return json(req, {
    mode: 'stripe',
    payment_intent_id: intent.id,
    client_secret: intent.client_secret,
    customer_session_client_secret: await customerSessionSecret(s, customer),
    amount_cents: intent.amount,
  })
}))
