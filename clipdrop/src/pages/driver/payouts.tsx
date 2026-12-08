import { useQuery } from '@tanstack/react-query'
import { Landmark } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { rpc } from '@/lib/api'
import { date, money } from '@/lib/format'
import type { Payout } from '@/lib/types'

const TONE = { pending: 'warning', paid: 'success', void: 'neutral' } as const

export default function DriverPayouts() {
  const q = useQuery({ queryKey: ['driver', 'payouts'], queryFn: () => rpc<Payout[]>('driver_payouts') })
  return (
    <div className="page space-y-4">
      <PageHeader title="Payouts" subtitle="Payout history from the ClipDrop ledger" />
      <InlineNotice tone="neutral">Payouts are created by ClipDrop from your unpaid balance and sent to your payout email. Automatic Stripe Connect transfers are not enabled yet.</InlineNotice>
      {q.isLoading ? <LoadingList rows={3} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState icon={Landmark} title="No payouts yet" body="Once ClipDrop pays out your balance it'll be listed here." />
        : (
          <Card className="divide-y divide-line">
            {q.data.map((p) => (
              <div key={p.id} className="flex items-center gap-3 p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="money font-semibold">{money(p.amount_cents)}</p>
                  <p className="text-xs text-ink-3">{p.earning_count} earning{p.earning_count === 1 ? '' : 's'} · created {date(p.created_at)}{p.paid_at ? ` · paid ${date(p.paid_at)}` : ''}{p.reference ? ` · ref ${p.reference}` : ''}</p>
                </div>
                <Badge tone={TONE[p.status]}>{p.status === 'pending' ? 'Processing' : p.status === 'paid' ? 'Paid' : 'Voided'}</Badge>
              </div>
            ))}
          </Card>
        )}
    </div>
  )
}
