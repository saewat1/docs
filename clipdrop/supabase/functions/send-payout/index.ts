// Admin → send one pending ledger payout to the courier's Stripe Express account.
// Needs available balance on the platform account (in test mode, pay with 4000 0000 0000 0077).
import { handler, HttpError, json, rpc, serviceClient, userClient } from '../_shared/http.ts'
import { stripe } from '../_shared/stripe.ts'
import { sendPayoutTransfer, type TransferBegin } from '../_shared/payout-transfer.ts'

Deno.serve(handler(async (req) => {
  const { client } = await userClient(req)
  const { payout_id } = await req.json().catch(() => ({}))
  if (typeof payout_id !== 'string') throw new HttpError(400, 'payout_id is required')
  const svc = serviceClient()
  const s = stripe()
  try {
    const r = await sendPayoutTransfer(payout_id, {
      begin: (id) => rpc<TransferBegin>(client, 'admin_begin_stripe_transfer', { _payout_id: id }),
      rpc: (fn, args) => rpc(svc, fn, args),
      findExisting: async (group) => (await s.transfers.list({ transfer_group: group, limit: 1 })).data[0] ?? null,
      createTransfer: (params, idempotencyKey) => s.transfers.create(params, { idempotencyKey }),
    })
    return json(req, { ok: true, ...r })
  } catch (e) {
    if (e instanceof HttpError) throw e
    // Stripe errors (e.g. insufficient available balance) are safe to show to an admin.
    const message = (e as { raw?: { message?: string } })?.raw?.message ?? (e as Error).message
    throw new HttpError(402, `Stripe refused the transfer: ${message}`)
  }
}))
