/**
 * Sends one ledger payout to a courier's Stripe Express account. Runtime-agnostic
 * (edge function, local simulator, tests).
 *
 * Exactly-once: the admin's begin step locks the payout ('sending'); the Stripe call
 * uses an idempotency key AND we first look for an existing transfer in the payout's
 * transfer group, so a retry after a timeout never pays twice.
 */
export interface TransferBegin { payout_id: string; driver_id: string; amount_cents: number; destination: string }

export interface TransferDeps {
  /** admin_begin_stripe_transfer, called AS THE ADMIN (it checks the admin role). */
  begin: (payoutId: string) => Promise<TransferBegin>
  /** Service-role RPC. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<any>
  findExisting: (transferGroup: string) => Promise<{ id: string } | null>
  createTransfer: (params: {
    amount: number; currency: 'usd'; destination: string; transfer_group: string
    description: string; metadata: Record<string, string>
  }, idempotencyKey: string) => Promise<{ id: string }>
}

export async function sendPayoutTransfer(payoutId: string, deps: TransferDeps): Promise<{ transfer_id: string }> {
  const b = await deps.begin(payoutId)
  const group = `payout_${b.payout_id}`
  try {
    const existing = await deps.findExisting(group)
    const transfer = existing ?? await deps.createTransfer({
      amount: b.amount_cents, currency: 'usd', destination: b.destination, transfer_group: group,
      description: 'ClipDrop courier payout', metadata: { payout_id: b.payout_id, driver_id: b.driver_id },
    }, `clipdrop-payout-${b.payout_id}`)
    await deps.rpc('svc_transfer_succeeded', { _payout_id: b.payout_id, _transfer_id: transfer.id })
    return { transfer_id: transfer.id }
  } catch (e) {
    const message = (e as Error)?.message ?? 'Transfer failed'
    await deps.rpc('svc_transfer_failed', { _payout_id: b.payout_id, _error: message }).catch(() => {})
    throw e
  }
}
