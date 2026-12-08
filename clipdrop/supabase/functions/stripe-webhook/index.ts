// Stripe → ClipDrop. Verifies the signature, then applies the event idempotently.
// Configure in Stripe: endpoint https://<project>.supabase.co/functions/v1/stripe-webhook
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
  try {
    event = await s.webhooks.constructEventAsync(body, signature, env('STRIPE_WEBHOOK_SECRET'), undefined, cryptoProvider)
  } catch (e) {
    console.warn('Invalid Stripe signature', (e as Error).message)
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
