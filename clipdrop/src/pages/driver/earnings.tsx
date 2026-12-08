import { useQuery } from '@tanstack/react-query'
import { Wallet, FlaskConical } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { rpc } from '@/lib/api'
import { date, money } from '@/lib/format'
import type { EarningsSummary } from '@/lib/types'

export default function DriverEarnings() {
  const q = useQuery({ queryKey: ['driver', 'earnings'], queryFn: () => rpc<EarningsSummary>('driver_earnings_summary') })
  if (q.isLoading) return <div className="page"><LoadingList rows={3} /></div>
  if (q.error) return <div className="page"><ErrorState error={q.error} retry={() => q.refetch()} /></div>
  const e = q.data!
  return (
    <div className="page space-y-4">
      <PageHeader title="Earnings" subtitle="Base pay + rush bonus + 100% of tips" />
      <Card className="bg-ink p-5 text-white">
        <p className="text-sm text-white/70">Today</p>
        <p className="money text-4xl font-extrabold">{money(e.today_cents)}</p>
        <div className="mt-4 grid grid-cols-3 gap-2 text-sm">
          <div><p className="text-white/60">This week</p><p className="money font-semibold">{money(e.week_cents)}</p></div>
          <div><p className="text-white/60">Tips (all)</p><p className="money font-semibold">{money(e.tips_cents)}</p></div>
          <div><p className="text-white/60">Deliveries</p><p className="font-semibold">{e.deliveries}</p></div>
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-3">
        <Card className="p-4"><p className="text-sm text-ink-3">Unpaid balance</p><p className="money text-xl font-bold">{money(e.unpaid_cents)}</p></Card>
        <Card className="p-4"><p className="text-sm text-ink-3">All time</p><p className="money text-xl font-bold">{money(e.all_time_cents)}</p></Card>
      </div>
      <InlineNotice tone={e.pay_terms.demo_defaults ? 'warning' : 'neutral'} icon={e.pay_terms.demo_defaults ? FlaskConical : Wallet}>
        Current pay terms: {money(e.pay_terms.base_cents)} per delivery + {money(e.pay_terms.rush_bonus_cents)} rush bonus.
        {e.pay_terms.demo_defaults && ' These are demo default values, not final pay rates.'}
      </InlineNotice>
      <section>
        <h2 className="mb-2 text-lg font-bold">Recent deliveries</h2>
        {!e.recent.length ? <EmptyState icon={Wallet} title="No earnings yet" body="Completed deliveries and tips will show up here." /> : (
          <Card className="divide-y divide-line">
            {e.recent.map((r) => (
              <div key={r.order_id} className="flex items-center gap-3 p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">#{r.order_number} {r.speed === 'rush' && <Badge tone="crimson" className="ml-1">Rush</Badge>}</p>
                  <p className="text-xs text-ink-3">{date(r.delivered_at)} · base {money(r.base_cents ?? 0)}{r.rush_bonus_cents ? ` + rush ${money(r.rush_bonus_cents)}` : ''}{r.tip_cents ? ` + tip ${money(r.tip_cents)}` : ''}</p>
                </div>
                <div className="text-right"><p className="money font-semibold">{money(r.total_cents)}</p><p className="text-xs text-ink-3">{r.paid_out ? 'Paid out' : 'Unpaid'}</p></div>
              </div>
            ))}
          </Card>
        )}
      </section>
    </div>
  )
}
