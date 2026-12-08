import * as React from 'react'
import { useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, FastForward, Flag, FlagOff, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/shell'
import { ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { OrderMap, type MapPoint } from '@/components/order-map'
import { ChatPanel } from '@/components/chat'
import { StatusTimeline } from '@/components/timeline'
import { PriceSummary, StatusPill } from '@/components/commerce'
import { rpc } from '@/lib/api'
import { dateTime, money } from '@/lib/format'
import { PAYMENT_LABEL, isLive } from '@/lib/status'
import { LIVE_POLL_MS } from '@/lib/config'
import type { OrderDetail } from '@/lib/types'
import { toast } from 'sonner'
import { ReasonDialog, TIER_LABEL } from './common'

type Action = 'cancel' | 'advance' | 'reassign' | 'flag' | null

export default function AdminOrder() {
  const { orderId } = useParams()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['order', orderId], queryFn: () => rpc<OrderDetail>('get_order', { _order_id: orderId }), refetchInterval: LIVE_POLL_MS })
  const [action, setAction] = React.useState<Action>(null)
  const act = useMutation({
    mutationFn: ({ a, reason }: { a: Exclude<Action, null>; reason: string }) => {
      if (a === 'cancel') return rpc('admin_cancel_order', { _order_id: orderId, _reason: reason })
      if (a === 'advance') return rpc('admin_advance_order', { _order_id: orderId, _reason: reason })
      if (a === 'reassign') return rpc('admin_reassign_order', { _order_id: orderId, _reason: reason })
      return rpc('admin_flag_order', { _order_id: orderId, _flagged: true, _reason: reason })
    },
    onSuccess: () => { toast.success('Done — logged to the audit trail'); setAction(null); qc.invalidateQueries({ queryKey: ['order', orderId] }); qc.invalidateQueries({ queryKey: ['admin'] }) },
  })
  const unflag = useMutation({
    mutationFn: () => rpc('admin_flag_order', { _order_id: orderId, _flagged: false, _reason: 'Resolved' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['order', orderId] }),
  })
  if (q.isLoading) return <LoadingList rows={4} />
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />
  const o = q.data!
  const points: MapPoint[] = [{ lat: o.store.lat, lng: o.store.lng, kind: 'store', label: o.store.name }, { lat: o.delivery_lat, lng: o.delivery_lng, kind: 'dest', label: 'Drop-off' }]
  if (o.driver_location) points.push({ lat: o.driver_location.lat, lng: o.driver_location.lng, kind: 'driver', label: 'Courier', stale: o.driver_location.stale })
  const dialogs: Record<Exclude<Action, null>, { title: string; cta: string; description: string; danger?: boolean }> = {
    cancel: { title: 'Cancel order', cta: 'Cancel order', danger: true, description: 'Releases the card hold (or refunds if captured), restocks items and notifies the customer and courier.' },
    advance: { title: 'Advance to next step', cta: 'Advance', description: 'Use when the courier cannot update the app (e.g. phone died). Earnings are recorded on delivery as usual.' },
    reassign: { title: 'Reassign courier', cta: 'Reassign', description: 'Removes the courier and sends the order back to dispatch at its original priority.' },
    flag: { title: 'Flag order', cta: 'Flag', description: 'Flags this order for follow-up.' },
  }
  return (
    <div className="space-y-4">
      <PageHeader back="/admin/orders" title={<span className="flex items-center gap-2">Order #{o.order_number} <StatusPill status={o.status} label={o.status_label} /></span>}
        subtitle={`Created ${dateTime(o.created_at)} · ${o.store.name}`} />
      <div className="flex flex-wrap gap-2">
        <Badge tone={o.speed === 'rush' ? 'crimson' : 'neutral'}>{o.speed === 'rush' ? 'Rush' : 'Standard'}</Badge>
        {o.priority_tier && <Badge tone={o.priority_tier <= 2 ? 'gold' : 'neutral'}>Tier {o.priority_tier}: {TIER_LABEL[o.priority_tier]}</Badge>}
        <Badge tone="neutral">{o.payment_status ? PAYMENT_LABEL[o.payment_status] : 'No payment'}</Badge>
      </div>
      {o.flagged && <InlineNotice tone="warning" icon={Flag}><span className="flex flex-wrap items-center gap-2">Flagged: {o.flag_reason ?? 'no reason'} <Button size="sm" variant="outline" onClick={() => unflag.mutate()} loading={unflag.isPending}><FlagOff />Clear flag</Button></span></InlineNotice>}
      {o.payment_error && <InlineNotice tone="warning">Payment: {o.payment_error}</InlineNotice>}
      {o.status === 'searching' && o.dispatch && <InlineNotice tone="info">{o.dispatch.note ?? 'Searching'} · round {o.dispatch.round}{o.dispatch.radius_km ? ` · ${o.dispatch.radius_km} km radius` : ''} · {o.dispatch.live_offers} live offer(s)</InlineNotice>}

      <div className="flex flex-wrap gap-2">
        {isLive(o.status) && <Button variant="danger" size="sm" onClick={() => setAction('cancel')}><Ban />Cancel</Button>}
        {['accepted', 'at_store', 'picked_up', 'en_route'].includes(o.status) && <Button variant="outline" size="sm" onClick={() => setAction('advance')}><FastForward />Advance step</Button>}
        {['accepted', 'at_store'].includes(o.status) && <Button variant="outline" size="sm" onClick={() => setAction('reassign')}><Shuffle />Reassign courier</Button>}
        {!o.flagged && <Button variant="outline" size="sm" onClick={() => setAction('flag')}><Flag />Flag</Button>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <OrderMap className="h-64" points={points} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Card className="p-4 text-sm">
              <p className="eyebrow mb-1">Customer</p>
              <p className="font-semibold">{o.customer?.full_name ?? '—'}</p>
              <p className="text-ink-3">{o.customer?.email}{o.customer?.phone ? ` · ${o.customer.phone}` : ''}</p>
              <p className="mt-2">{o.delivery_address.line1}{o.delivery_address.line2 ? `, ${o.delivery_address.line2}` : ''}, {o.delivery_address.city} {o.delivery_address.postal_code}</p>
              {o.delivery_address.instructions && <p className="text-ink-3">“{o.delivery_address.instructions}”</p>}
              {o.is_priority_member && <Badge tone="gold" className="mt-2">Member at order time</Badge>}
            </Card>
            <Card className="p-4 text-sm">
              <p className="eyebrow mb-1">Courier</p>
              {o.driver ? (<>
                <p className="font-semibold">{o.driver.full_name}</p>
                <p className="text-ink-3">{o.driver.vehicle_description ?? o.driver.vehicle_type}{o.driver.phone ? ` · ${o.driver.phone}` : ''}</p>
                {o.driver_location && <p className="mt-2 text-ink-3">Location {o.driver_location.stale ? 'stale' : 'live'} · {dateTime(o.driver_location.updated_at)}</p>}
              </>) : <p className="text-ink-3">Not assigned</p>}
              {o.earnings && <p className="mt-2">Earnings: base {money(o.earnings.base_cents)} + rush {money(o.earnings.rush_bonus_cents)} + tip {money(o.earnings.tip_cents)}</p>}
            </Card>
          </div>
          <Card className="p-4">
            <h2 className="mb-2 font-semibold">Items</h2>
            <ul className="divide-y divide-line text-sm">
              {o.items.map((i) => (
                <li key={i.id} className="flex justify-between gap-3 py-2">
                  <span>{i.quantity}× {i.name} <span className="text-ink-3">· {i.brand}</span>{i.substitution_note && <span className="block text-xs text-warning">Sub: {i.substitution_note}</span>}</span>
                  <span className="money">{money(i.line_total_cents)}</span>
                </li>
              ))}
            </ul>
            {o.notes && <p className="mt-2 text-sm text-ink-3">Note: {o.notes}</p>}
            {o.pricing && <div className="mt-3 border-t border-line pt-3"><PriceSummary p={o.pricing} /></div>}
            {o.tip && <p className="mt-2 text-sm">Tip: {money(o.tip.amount_cents)} ({o.tip.status})</p>}
          </Card>
        </div>
        <div className="space-y-4">
          <Card className="p-4"><StatusTimeline order={o} /></Card>
          <ChatPanel orderId={o.id} title="Order chat (support)" />
          <Card className="p-4 text-xs">
            <h2 className="mb-2 text-sm font-semibold">Event log</h2>
            <ul className="space-y-1.5">{o.events.map((e, i) => <li key={i}><span className="text-ink-3">{dateTime(e.created_at)}</span> · {e.label} <span className="text-ink-3">by {e.actor_kind}</span>{e.note && <span className="block text-ink-3">“{e.note}”</span>}</li>)}</ul>
          </Card>
        </div>
      </div>
      {action && <ReasonDialog open onOpenChange={(v) => { if (!v) { setAction(null); act.reset() } }} {...dialogs[action]} pending={act.isPending} error={act.error}
        onConfirm={(reason) => act.mutate({ a: action, reason })} />}
    </div>
  )
}
