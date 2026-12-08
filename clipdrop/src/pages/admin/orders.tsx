import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ClipboardList, Flag } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/shell'
import { StatusPill } from '@/components/commerce'
import { EmptyState, ErrorState, LoadingList } from '@/components/states'
import { rpc } from '@/lib/api'
import { dateTime, money } from '@/lib/format'
import { PAYMENT_LABEL } from '@/lib/status'
import { LIVE_POLL_MS } from '@/lib/config'
import type { OrderSummary } from '@/lib/types'
import { Table, Td, Th, TIER_LABEL } from './common'

const STATUSES = [['', 'All statuses'], ['active', 'Active (with courier)'], ['searching', 'Searching'], ['pending', 'Awaiting payment'],
  ['accepted', 'Accepted'], ['at_store', 'At store'], ['picked_up', 'Picked up'], ['en_route', 'On the way'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']]

export default function AdminOrders() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const flagged = params.get('flagged') === '1'
  const q = useQuery({ queryKey: ['admin', 'orders', status, flagged], queryFn: () => rpc<OrderSummary[]>('admin_list_orders', { _status: status || null, _flagged_only: flagged, _limit: 200 }), refetchInterval: LIVE_POLL_MS * 2 })
  const set = (k: string, v: string | null) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  return (
    <div className="space-y-4">
      <PageHeader title="Orders" subtitle="Dispatch priority: member rush → member standard → rush → standard, then oldest first" />
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="Status" className="w-56" value={status} onChange={(e) => set('status', e.target.value || null)}>
          {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={flagged} onCheckedChange={(v) => set('flagged', v ? '1' : null)} />Flagged & payment issues</label>
      </div>
      {q.isLoading ? <LoadingList rows={5} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState icon={ClipboardList} title="No orders match" body="Try a different status filter." />
        : (
          <Table>
            <thead><tr><Th>Order</Th><Th>Status</Th><Th>Priority</Th><Th>Customer</Th><Th>Courier</Th><Th>Payment</Th><Th className="text-right">Total</Th><Th>Created</Th></tr></thead>
            <tbody>
              {q.data.map((o) => (
                <tr key={o.id} className="hover:bg-sunken/50">
                  <Td><Link className="font-semibold underline-offset-2 hover:underline" to={`/admin/orders/${o.id}`}>#{o.order_number}</Link>{o.flagged && <Flag className="ml-1.5 inline size-4 text-crimson" aria-label="Flagged" />}<p className="max-w-48 truncate text-xs text-ink-3">{o.store.name}</p></Td>
                  <Td><StatusPill status={o.status} label={o.status_label} />{o.status === 'searching' && o.dispatch_note && <p className="mt-1 max-w-56 text-xs text-ink-3">{o.dispatch_note}</p>}</Td>
                  <Td><Badge tone={o.priority_tier && o.priority_tier <= 2 ? 'gold' : o.speed === 'rush' ? 'crimson' : 'neutral'}>{TIER_LABEL[o.priority_tier ?? 4]}</Badge></Td>
                  <Td className="max-w-48 truncate">{o.customer_email}</Td>
                  <Td>{o.driver_name ?? <span className="text-ink-4">—</span>}</Td>
                  <Td className="text-xs">{PAYMENT_LABEL[o.payment_status]}</Td>
                  <Td className="money text-right font-medium">{money(o.total_cents)}</Td>
                  <Td className="whitespace-nowrap text-xs text-ink-3">{dateTime(o.created_at)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
    </div>
  )
}
