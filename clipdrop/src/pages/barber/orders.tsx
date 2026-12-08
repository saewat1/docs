import { Link } from 'react-router'
import { ReceiptText, RotateCcw } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState, LoadingList } from '@/components/states'
import { StatusPill } from '@/components/commerce'
import { useMyOrders } from '@/lib/hooks'
import { dateTime, money } from '@/lib/format'
import { useReorder } from './home'

export default function Orders() {
  const orders = useMyOrders()
  const reorder = useReorder()
  return (
    <div className="page">
      <PageHeader title="Orders" subtitle="Track deliveries, view receipts and reorder." />
      {orders.isLoading ? <LoadingList rows={4} /> : orders.error ? <ErrorState error={orders.error} retry={() => orders.refetch()} />
        : !orders.data?.length ? <EmptyState icon={ReceiptText} title="No orders yet" body="Your deliveries will show up here." action={<Button asChild><Link to="/shop">Start shopping</Link></Button>} />
        : (
          <ul className="space-y-3">
            {orders.data.map((o) => (
              <li key={o.id} className="rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
                <Link to={`/orders/${o.id}`} className="block">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold">#{o.order_number} · {o.store.name}</p>
                      <p className="text-sm text-ink-3">{dateTime(o.created_at)} · {o.item_count} item{o.item_count === 1 ? '' : 's'}</p>
                      <p className="mt-1 truncate text-sm text-ink-2">{o.items_preview}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1"><StatusPill status={o.status} label={o.status_label} /><span className="money text-sm font-semibold">{money(o.total_cents)}</span></div>
                  </div>
                </Link>
                {(o.status === 'delivered' || o.status === 'cancelled') && (
                  <div className="mt-3 flex gap-2 border-t border-line pt-3">
                    <Button size="sm" variant="outline" onClick={() => reorder.mutate(o.id)} loading={reorder.isPending && reorder.variables === o.id}><RotateCcw />Reorder</Button>
                    <Button size="sm" variant="ghost" asChild><Link to={`/orders/${o.id}/receipt`}>Receipt</Link></Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}
