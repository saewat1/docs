import * as React from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, FlaskConical } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Segmented } from '@/components/ui/tabs'
import { PageHeader } from '@/components/shell'
import { ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { ColumnChart } from '@/components/bar-chart'
import { rpc } from '@/lib/api'
import { money } from '@/lib/format'
import { LIVE_POLL_MS } from '@/lib/config'

interface Overview {
  days: number
  daily: { day: string; orders: number; delivered: number; revenue_cents: number; avg_delivery_minutes: number | null }[]
  totals: { orders: number; delivered: number; gross_revenue_cents: number; fee_revenue_cents: number; avg_delivery_minutes: number | null
            driver_earnings_cents: number; tips_cents: number; payouts_paid_cents: number; unpaid_driver_balance_cents: number }
  live: { searching: number; active: number; awaiting_payment: number; online_drivers: number; active_members: number; flagged: number; payment_issues: number }
  settings_are_demo_defaults: boolean
}

const compactMoney = (c: number) => (c >= 100_000_00 ? `$${(c / 100_000_00).toFixed(1)}K`.replace('.0K', 'K') : c >= 1000_00 ? `$${Math.round(c / 1000_00)}K` : `$${Math.round(c / 100)}`)
const dayLabel = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

function Stat({ label, value, to, alert }: { label: string; value: React.ReactNode; to?: string; alert?: boolean }) {
  const body = (
    <Card className={`h-full p-4 ${to ? 'transition-colors hover:border-line-strong' : ''}`}>
      <p className="text-sm text-ink-3">{label}</p>
      <p className="mt-1 flex items-center gap-1.5 text-2xl font-semibold tabular-nums">{alert && <AlertTriangle className="size-5 text-warning" aria-label="Needs attention" />}{value}</p>
    </Card>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

export default function AdminOverview() {
  const [days, setDays] = React.useState('14')
  const q = useQuery({ queryKey: ['admin', 'overview', days], queryFn: () => rpc<Overview>('admin_overview', { _days: Number(days) }), refetchInterval: LIVE_POLL_MS * 3 })
  return (
    <div className="space-y-5">
      <PageHeader title="Overview" subtitle="Live operations and recent performance" />
      {q.isLoading ? <LoadingList rows={4} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} /> : (() => {
        const o = q.data!
        return (<>
          {o.settings_are_demo_defaults && <InlineNotice tone="warning" icon={FlaskConical}>Fees, tax and courier pay are still demo default values. Review them in <Link className="font-semibold underline" to="/admin/settings">Settings</Link>.</InlineNotice>}
          <section aria-label="Live">
            <h2 className="eyebrow mb-2">Right now</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Searching for courier" value={o.live.searching} to="/admin/orders?status=searching" alert={o.live.searching > 0} />
              <Stat label="Active deliveries" value={o.live.active} to="/admin/orders?status=active" />
              <Stat label="Couriers online" value={o.live.online_drivers} to="/admin/users?role=driver" />
              <Stat label="Active members" value={o.live.active_members} to="/admin/subscriptions" />
              <Stat label="Awaiting payment" value={o.live.awaiting_payment} to="/admin/orders?status=pending" />
              <Stat label="Flagged / payment issues" value={o.live.flagged + o.live.payment_issues} to="/admin/orders?flagged=1" alert={o.live.flagged + o.live.payment_issues > 0} />
              <Stat label="Unpaid courier balance" value={money(o.totals.unpaid_driver_balance_cents)} to="/admin/payouts" />
              <Stat label="Avg. delivery time" value={o.totals.avg_delivery_minutes != null ? `${o.totals.avg_delivery_minutes} min` : '—'} />
            </div>
          </section>
          <div className="flex items-center justify-between gap-3">
            <h2 className="eyebrow">Last {o.days} days</h2>
            <Segmented label="Date range" value={days} onChange={setDays} options={[{ value: '7', label: '7d' }, { value: '14', label: '14d' }, { value: '30', label: '30d' }]} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Paid orders" value={o.totals.orders} />
            <Stat label="Delivered GMV" value={money(o.totals.gross_revenue_cents)} />
            <Stat label="Delivery + rush fees" value={money(o.totals.fee_revenue_cents)} />
            <Stat label="Tips to couriers" value={money(o.totals.tips_cents)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h3 className="font-semibold">Orders per day</h3>
              <p className="mb-3 text-xs text-ink-3">Paid or dispatched orders, by day created</p>
              <ColumnChart title="Orders" data={o.daily.map((d) => ({ key: d.day, label: dayLabel(d.day), value: d.orders, display: String(d.orders) }))} />
            </Card>
            <Card className="p-4">
              <h3 className="font-semibold">Delivered revenue per day</h3>
              <p className="mb-3 text-xs text-ink-3">Order totals of delivered orders, by day created</p>
              <ColumnChart title="Revenue" formatTick={compactMoney} data={o.daily.map((d) => ({ key: d.day, label: dayLabel(d.day), value: d.revenue_cents, display: money(d.revenue_cents) }))} />
            </Card>
          </div>
        </>)
      })()}
    </div>
  )
}
