import * as React from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, Landmark } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { callFunction, errorMessage, rpc } from '@/lib/api'
import { date, money } from '@/lib/format'
import type { ConnectStatus, Payout } from '@/lib/types'
import { toast } from 'sonner'

const TONE = { pending: 'warning', paid: 'success', void: 'neutral' } as const
type LinkResult = { mode: 'stripe'; url: string } | { mode: 'demo' }

function StripePayoutsCard() {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [demoOpen, setDemoOpen] = React.useState(false)
  const status = useQuery({ queryKey: ['driver', 'connect'], queryFn: () => rpc<ConnectStatus>('driver_connect_status') })
  const refreshed = React.useRef(false)
  // Back from Stripe: ask the server to re-read the account now instead of waiting for the webhook.
  React.useEffect(() => {
    if (!params.get('connect') || refreshed.current) return
    refreshed.current = true
    callFunction<ConnectStatus>('connect-onboarding', { action: 'refresh' })
      .then((s) => { qc.setQueryData(['driver', 'connect'], s); if (s.payouts_enabled) toast.success('Stripe payouts are ready') })
      .catch(() => {}).finally(() => { params.delete('connect'); setParams(params, { replace: true }) })
  }, [params, setParams, qc])
  const open = useMutation({
    mutationFn: (action: 'start' | 'dashboard') => callFunction<LinkResult>('connect-onboarding', { action }),
    onSuccess: (r) => { if (r.mode === 'stripe') window.location.assign(r.url); else setDemoOpen(true); qc.invalidateQueries({ queryKey: ['driver', 'connect'] }) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const demo = useMutation({
    mutationFn: () => callFunction<ConnectStatus>('demo-complete-connect'),
    onSuccess: (s) => { qc.setQueryData(['driver', 'connect'], s); setDemoOpen(false); toast.success('Stripe payouts are ready (demo)') },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const s = status.data
  if (status.isLoading) return <LoadingList rows={1} />
  if (status.error) return <ErrorState error={status.error} retry={() => status.refetch()} />
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-ink-2">{s?.payouts_enabled ? <CheckCircle2 className="size-5 text-success" /> : <Landmark className="size-5" />}</div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{s?.payouts_enabled ? 'Direct deposit via Stripe is on' : s?.has_account ? 'Finish your Stripe setup' : 'Get paid straight to your bank'}</p>
          <p className="text-sm text-ink-3">
            {s?.payouts_enabled ? 'When ClipDrop sends a payout, Stripe deposits it to your bank. Tips are included in full.'
              : s?.has_account ? `Stripe still needs ${s.requirements_due > 0 ? `${s.requirements_due} more detail${s.requirements_due === 1 ? '' : 's'}` : 'to verify your details'} before it can pay you.`
              : 'Stripe collects your ID and bank details securely — ClipDrop never sees your account number.'}
          </p>
        </div>
      </div>
      {s?.payouts_enabled
        ? <Button variant="outline" size="sm" loading={open.isPending} onClick={() => open.mutate('dashboard')}><ExternalLink />Open Stripe dashboard</Button>
        : <Button size="sm" loading={open.isPending} onClick={() => open.mutate('start')}>{s?.has_account ? 'Continue Stripe setup' : 'Set up payouts with Stripe'}</Button>}
      <Dialog open={demoOpen} onOpenChange={setDemoOpen}>
        <DialogContent title="Stripe setup (demo)" description="In production this opens Stripe’s secure onboarding, where you add your ID and bank account.">
          {s?.payouts_enabled
            ? <p className="text-sm text-ink-3">Your simulated Stripe account is active. There is no real dashboard in demo mode.</p>
            : <Button block loading={demo.isPending} onClick={() => demo.mutate()}>Finish setup (simulated)</Button>}
        </DialogContent>
      </Dialog>
    </Card>
  )
}

export default function DriverPayouts() {
  const q = useQuery({ queryKey: ['driver', 'payouts'], queryFn: () => rpc<Payout[]>('driver_payouts') })
  return (
    <div className="page space-y-4">
      <PageHeader title="Payouts" subtitle="Your earnings, paid out by ClipDrop" />
      <StripePayoutsCard />
      <InlineNotice tone="neutral">ClipDrop bundles your unpaid balance into a payout. With Stripe set up it’s deposited automatically; otherwise ClipDrop pays you directly and records the reference here.</InlineNotice>
      {q.isLoading ? <LoadingList rows={3} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState icon={Landmark} title="No payouts yet" body="Once ClipDrop pays out your balance it'll be listed here." />
        : (
          <Card className="divide-y divide-line">
            {q.data.map((p) => (
              <div key={p.id} className="flex items-center gap-3 p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="money font-semibold">{money(p.amount_cents)}</p>
                  <p className="text-xs text-ink-3">{p.earning_count} earning{p.earning_count === 1 ? '' : 's'} · created {date(p.created_at)}{p.paid_at ? ` · paid ${date(p.paid_at)}` : ''}{p.method === 'stripe_connect' && p.status === 'paid' ? ' · via Stripe' : ''}</p>
                </div>
                <Badge tone={TONE[p.status]}>{p.status === 'pending' ? 'Processing' : p.status === 'paid' ? 'Paid' : 'Voided'}</Badge>
              </div>
            ))}
          </Card>
        )}
    </div>
  )
}
