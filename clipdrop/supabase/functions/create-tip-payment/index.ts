// POST { order_id, amount_cents } → { mode: 'stripe', client_secret }
// Tips are recorded (and credited 100% to the courier) only when Stripe confirms payment via webhook.
import { handler, json, rpc, serviceClient, userClient } from '../_shared/http.ts'
import { customerSessionSecret, ensureCustomer, stripe } from '../_shared/stripe.ts'

Deno.serve(handler(async (req) => {
  const { client, userId, email } = await userClient(req)
  const { order_id, amount_cents } = await req.json()
  const tip = await rpc(client, 'prepare_tip', { _order_id: order_id, _amount_cents: Math.round(Number(amount_cents)) })
  const s = stripe()
  const svc = serviceClient()
  const customer = await ensureCustomer(s, svc, userId, email ?? tip.email)

  let intent = tip.stripe_payment_intent_id ? await s.paymentIntents.retrieve(tip.stripe_payment_intent_id) : null
  if (!intent || intent.status === 'canceled' || intent.amount !== tip.amount_cents) {
    intent = await s.paymentIntents.create({
      amount: tip.amount_cents,
      currency: 'usd',
      customer,
      automatic_payment_methods: { enabled: true },
      description: `Tip for ClipDrop order #${tip.order_number}`,
      metadata: { kind: 'tip', order_id: tip.order_id, tip_id: tip.tip_id, user_id: userId },
    }, { idempotencyKey: `clipdrop-tip-${tip.tip_id}-${tip.amount_cents}` })
    await rpc(svc, 'svc_attach_tip_payment_intent', {
      _tip_id: tip.tip_id, _payment_intent_id: intent.id, _amount_cents: intent.amount,
    })
  }
  return json(req, {
    mode: 'stripe', payment_intent_id: intent.id, client_secret: intent.client_secret,
    customer_session_client_secret: await customerSessionSecret(s, customer), amount_cents: intent.amount,
  })
}))
