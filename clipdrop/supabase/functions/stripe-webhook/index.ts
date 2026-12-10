// Stripe → ClipDrop. Verifies the signature, then applies the event idempotently.
// Configure in Stripe: endpoint https://<project>.supabase.co/functions/v1/stripe-webhook
// Courier payouts also need a second endpoint (same URL) for "Events on Connected accounts"
// (account.updated); put its signing secret in STRIPE_CONNECT_WEBHOOK_SECRET.
import { env, rpc, serviceClient } from '../_shared/http.ts'
import { cryptoProvider, stripe } from '../_shared/stripe.ts'
import { processStripeEvent } from '../_shared/stripe-handlers.ts'

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const signature = req.headers.get('stripe-signature')
  if (!signature) return new Response('Missing signature', { status: 400 })
  const body = await req.text()
  const s = stripe()
  let event
  const secrets = [env('STRIPE_WEBHOOK_SECRET'), Deno.env.get('STRIPE_CONNECT_WEBHOOK_SECRET')].filter(Boolean) as string[]
  for (const secret of secrets) {
    try {
      event = await s.webhooks.constructEventAsync(body, signature, secret, undefined, cryptoProvider)
      break
    } catch { /* try the next endpoint's secret */ }
  }
  if (!event) {
    console.warn('Invalid Stripe signature')
    return new Response('Invalid signature', { status: 400 })
  }
  const svc = serviceClient()
  try {
    const result = await processStripeEvent(event as never, {
      rpc: (fn, args) => rpc(svc, fn, args),
      cancelPaymentIntent: async (id) => {
        await s.paymentIntents.cancel(id, {}, { idempotencyKey: `clipdrop-cancel-${id}` }).catch((e) => {
          if (!String(e?.message).includes('status of canceled')) throw e
        })
      },
      log: (msg, extra) => console.log(msg, extra),
    })
    return new Response(JSON.stringify({ received: true, ...result }), { headers: { 'Content-Type': 'application/json' } })
  } catch (e) {
    console.error('Webhook processing failed', event.id, e)
    return new Response('Processing failed', { status: 500 }) // Stripe will retry
  }
})
