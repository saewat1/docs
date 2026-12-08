// Scheduled (e.g. every minute via pg_cron + pg_net, see README). Captures held payments after
// delivery and releases holds for cancelled orders. Safe to run concurrently or repeatedly.
import { handler, json, rpc, serviceClient, requireCronSecret } from '../_shared/http.ts'
import { stripe } from '../_shared/stripe.ts'

Deno.serve(handler(async (req) => {
  requireCronSecret(req)
  const svc = serviceClient()
  const s = stripe()
  const jobs = await rpc<{ order_id: string; payment_intent_id: string; action: 'capture' | 'release' }[]>(svc, 'svc_payment_jobs', { _limit: 50 })
  const results = []
  for (const job of jobs) {
    try {
      const pi = await s.paymentIntents.retrieve(job.payment_intent_id)
      if (job.action === 'capture') {
        if (pi.status === 'requires_capture') {
          await s.paymentIntents.capture(pi.id, {}, { idempotencyKey: `clipdrop-capture-${pi.id}` })
        }
        if (pi.status === 'requires_capture' || pi.status === 'succeeded') {
          await rpc(svc, 'svc_payment_captured', { _payment_intent_id: pi.id })
        }
      } else {
        if (!['canceled', 'succeeded'].includes(pi.status)) {
          await s.paymentIntents.cancel(pi.id, {}, { idempotencyKey: `clipdrop-cancel-${pi.id}` })
        }
        if (pi.status !== 'succeeded') await rpc(svc, 'svc_payment_released', { _payment_intent_id: pi.id })
        else await rpc(svc, 'svc_flag_dispute', { _payment_intent_id: pi.id, _reason: 'Cancelled order was already captured — refund review' })
      }
      results.push({ ...job, ok: true })
    } catch (e) {
      console.error('payment job failed', job, e)
      results.push({ ...job, ok: false, error: (e as Error).message })
    }
  }
  return json(req, { processed: results.length, results })
}))
