import { Link, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Logo } from '@/components/brand'
import { ErrorState, LoadingPage } from '@/components/states'
import { PriceSummary, PriceRow } from '@/components/commerce'
import { rpc } from '@/lib/api'
import { dateTime, money } from '@/lib/format'
import { PAYMENT_LABEL } from '@/lib/status'
import type { OrderDetail } from '@/lib/types'

export default function Receipt() {
  const { id } = useParams()
  const q = useQuery({ queryKey: ['order', id], queryFn: () => rpc<OrderDetail>('get_order', { _order_id: id }) })
  if (q.isLoading) return <LoadingPage />
  if (q.error || !q.data) return <div className="page"><ErrorState error={q.error} retry={() => q.refetch()} /></div>
  const o = q.data
  return (
    <div className="page">
      <div className="no-print mb-3 flex items-center justify-between">
        <Link to={`/orders/${o.id}`} className="text-sm font-medium text-ink-3 hover:text-ink">← Order</Link>
        <Button size="sm" variant="outline" onClick={() => window.print()}><Printer />Print</Button>
      </div>
      <article className="rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-[var(--shadow-card)]">
        <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
          <Logo />
          <div className="text-right text-sm"><p className="font-semibold">Receipt</p><p className="text-ink-3">Order #{o.order_number}</p><p className="text-ink-3">{dateTime(o.created_at)}</p></div>
        </div>
        <div className="grid gap-4 border-b border-line py-4 text-sm sm:grid-cols-2">
          <div><p className="eyebrow mb-1">From</p><p className="font-medium">{o.store.name}</p><p className="text-ink-3">{o.store.address_line}, {o.store.city}, {o.store.state}</p></div>
          <div><p className="eyebrow mb-1">Delivered to</p><p className="font-medium">{o.delivery_address.label}</p><p className="text-ink-3">{o.delivery_address.line1}{o.delivery_address.line2 ? `, ${o.delivery_address.line2}` : ''}, {o.delivery_address.city}</p></div>
        </div>
        <table className="my-4 w-full text-sm">
          <thead><tr className="text-left text-ink-3"><th className="pb-2 font-medium">Item</th><th className="pb-2 text-right font-medium">Qty</th><th className="pb-2 text-right font-medium">Price</th><th className="pb-2 text-right font-medium">Total</th></tr></thead>
          <tbody className="divide-y divide-line">
            {o.items.map((i) => (
              <tr key={i.id}><td className="py-2">{i.name}<span className="block text-xs text-ink-3">{i.brand}</span></td><td className="py-2 text-right">{i.quantity}</td><td className="money py-2 text-right">{money(i.unit_price_cents)}</td><td className="money py-2 text-right">{money(i.line_total_cents)}</td></tr>
            ))}
          </tbody>
        </table>
        {o.pricing && <PriceSummary p={o.pricing} />}
        {o.tip?.status === 'confirmed' && <PriceRow label="Courier tip (charged separately)" value={money(o.tip.amount_cents)} />}
        <div className="mt-4 rounded-xl bg-sunken p-3 text-sm">
          <p><span className="text-ink-3">Speed:</span> <span className="capitalize">{o.speed}</span>{o.is_priority_member && ' · Priority Member'}</p>
          <p><span className="text-ink-3">Payment:</span> {o.payment_status ? PAYMENT_LABEL[o.payment_status] : '—'}</p>
          <p><span className="text-ink-3">Status:</span> {o.status_label}{o.delivered_at && ` · ${dateTime(o.delivered_at)}`}</p>
        </div>
      </article>
    </div>
  )
}
