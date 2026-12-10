import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { callFunction, rpc, errorMessage } from '@/lib/api'
import { date, money } from '@/lib/format'
import { toast } from 'sonner'
import { ReasonDialog, Table, Td, Th } from './common'

interface Ledger {
  drivers: { driver_id: string; full_name: string; payout_method: string; stripe_status: 'none' | 'pending' | 'ready'; payout_email: string | null; unpaid_cents: number; unpaid_tips_cents: number; lifetime_cents: number; last_paid_at: string | null }[]
  payouts: { id: string; driver_id: string; driver_name: string; amount_cents: number; status: 'pending' | 'paid' | 'void'; method: string; reference: string | null; stripe_ready: boolean; transfer_state: 'sending' | 'sent' | 'failed' | 'reversed' | null; transfer_error: string | null; note: string | null; created_at: string; paid_at: string | null }[]
}

export default function AdminPayouts() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'ledger'], queryFn: () => rpc<Ledger>('admin_payout_ledger') })
  const [dlg, setDlg] = React.useState<{ kind: 'paid' | 'void'; id: string } | null>(null)
  const done = (msg: string) => { toast.success(msg); setDlg(null); qc.invalidateQueries({ queryKey: ['admin'] }) }
  const create = useMutation({ mutationFn: (driverId: string) => rpc('admin_create_payout', { _driver_id: driverId }), onSuccess: () => done('Payout created'), onError: (e) => toast.error(errorMessage(e)) })
  const finish = useMutation({
    mutationFn: ({ kind, id, text }: { kind: 'paid' | 'void'; id: string; text: string }) =>
      kind === 'paid' ? rpc('admin_mark_payout_paid', { _payout_id: id, _reference: text }) : rpc('admin_void_payout', { _payout_id: id, _reason: text }),
    onSuccess: (_r, v) => done(v.kind === 'paid' ? 'Marked paid' : 'Payout voided — earnings returned to the unpaid balance'),
  })
  const stripeSend = useMutation({
    mutationFn: (payoutId: string) => callFunction<{ transfer_id: string; mode?: string }>('send-payout', { payout_id: payoutId }),
    onSuccess: (r) => done(`Sent via Stripe${r.mode === 'demo' ? ' (simulated)' : ''} · ${r.transfer_id}`),
    onError: (e) => { toast.error(errorMessage(e)); qc.invalidateQueries({ queryKey: ['admin', 'ledger'] }) },
  })
  return (
    <div className="space-y-5">
      <PageHeader title="Payout ledger" subtitle="Courier earnings = base pay + rush bonus + 100% of tips" />
      <InlineNotice tone="neutral">Create a payout to bundle a courier’s unpaid earnings. If the courier finished Stripe setup, <b>Send via Stripe</b> transfers it to their bank (one transfer per payout, never twice). Otherwise pay them outside the app and <b>Mark paid</b> with the reference.</InlineNotice>
      {q.isLoading ? <LoadingList rows={4} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} /> : (<>
        <section>
          <h2 className="mb-2 font-semibold">Balances</h2>
          {!q.data!.drivers.length ? <EmptyState icon={Banknote} title="No couriers yet" /> : (
            <Table>
              <thead><tr><Th>Courier</Th><Th>Payout to</Th><Th className="text-right">Unpaid</Th><Th className="text-right">of which tips</Th><Th className="text-right">Lifetime</Th><Th>Last paid</Th><Th /></tr></thead>
              <tbody>
                {q.data!.drivers.map((d) => (
                  <tr key={d.driver_id}>
                    <Td className="font-medium">{d.full_name}</Td>
                    <Td className="text-xs">{d.payout_email ?? '—'}<span className="block text-ink-3">{d.stripe_status === 'ready' ? 'Stripe (ready)' : d.stripe_status === 'pending' ? 'Stripe setup unfinished · manual' : 'Manual (ledger)'}</span></Td>
                    <Td className="money text-right font-semibold">{money(d.unpaid_cents)}</Td>
                    <Td className="money text-right text-xs">{money(d.unpaid_tips_cents)}</Td>
                    <Td className="money text-right text-xs">{money(d.lifetime_cents)}</Td>
                    <Td className="text-xs">{date(d.last_paid_at)}</Td>
                    <Td><Button size="sm" variant="outline" disabled={d.unpaid_cents <= 0} loading={create.isPending && create.variables === d.driver_id} onClick={() => create.mutate(d.driver_id)}>Create payout</Button></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>
        <section>
          <h2 className="mb-2 font-semibold">Payouts</h2>
          {!q.data!.payouts.length ? <p className="text-sm text-ink-3">No payouts created yet.</p> : (
            <Table>
              <thead><tr><Th>Created</Th><Th>Courier</Th><Th className="text-right">Amount</Th><Th>Status</Th><Th>Reference</Th><Th /></tr></thead>
              <tbody>
                {q.data!.payouts.map((p) => (
                  <tr key={p.id}>
                    <Td className="text-xs">{date(p.created_at)}</Td>
                    <Td>{p.driver_name}</Td>
                    <Td className="money text-right font-semibold">{money(p.amount_cents)}</Td>
                    <Td><Badge tone={p.status === 'paid' ? 'success' : p.status === 'pending' ? 'warning' : 'neutral'}>{p.status}</Badge></Td>
                    <Td className="text-xs">{p.reference ?? p.note ?? '—'}{p.paid_at && <span className="block text-ink-3">paid {date(p.paid_at)}{p.method === 'stripe_connect' ? ' via Stripe' : ''}</span>}
                      {p.transfer_state === 'failed' && <span className="block text-danger">Stripe: {p.transfer_error}</span>}
                      {p.transfer_state === 'reversed' && <span className="block text-danger">Reversed in Stripe — review</span>}
                      {p.transfer_state === 'sending' && <span className="block text-ink-3">Sending via Stripe…</span>}</Td>
                    <Td>{p.status === 'pending' && <div className="flex gap-1.5">
                      {p.stripe_ready && <Button size="sm" loading={stripeSend.isPending && stripeSend.variables === p.id} disabled={p.transfer_state === 'sending'} onClick={() => stripeSend.mutate(p.id)}>Send via Stripe</Button>}
                      <Button size="sm" variant={p.stripe_ready ? 'outline' : 'primary'} disabled={p.transfer_state === 'sending'} onClick={() => setDlg({ kind: 'paid', id: p.id })}>Mark paid</Button>
                      <Button size="sm" variant="ghost" disabled={p.transfer_state === 'sending'} onClick={() => setDlg({ kind: 'void', id: p.id })}>Void</Button></div>}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>
      </>)}
      {dlg && <ReasonDialog open onOpenChange={(v) => { if (!v) { setDlg(null); finish.reset() } }} pending={finish.isPending} error={finish.error}
        title={dlg.kind === 'paid' ? 'Mark payout paid' : 'Void payout'} cta={dlg.kind === 'paid' ? 'Mark paid' : 'Void payout'} danger={dlg.kind === 'void'}
        label={dlg.kind === 'paid' ? 'Transfer reference (bank / processor ID)' : 'Reason (saved to the audit log)'}
        description={dlg.kind === 'paid' ? 'Only mark paid after the money has actually been sent.' : 'The earnings go back into the courier’s unpaid balance.'}
        onConfirm={(text) => finish.mutate({ kind: dlg.kind, id: dlg.id, text })} />}
    </div>
  )
}
