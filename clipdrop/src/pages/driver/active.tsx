import * as React from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, MapPin, Navigation, Package, Phone, Store, Zap, Crown, StickyNote } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { OrderMap, type MapPoint } from '@/components/order-map'
import { ChatPanel } from '@/components/chat'
import { StatusTimeline } from '@/components/timeline'
import { ProductImage } from '@/components/commerce'
import { rpc, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useLiveInvalidate } from '@/lib/realtime'
import { LIVE_POLL_MS } from '@/lib/config'
import { DRIVER_NEXT } from '@/lib/status'
import { directionsUrl } from '@/lib/geo'
import { useLocationSharing } from '@/hooks/use-location-sharing'
import { money } from '@/lib/format'
import type { OrderDetail } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

export default function DriverActive() {
  const { me } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['driver', 'active'], queryFn: () => rpc<OrderDetail | null>('driver_active_delivery'), refetchInterval: LIVE_POLL_MS })
  const o = q.data
  useLiveInvalidate(o ? `order:${o.id}` : null, o ? [{ table: 'orders', filter: `id=eq.${o.id}` }] : [], [['driver', 'active']])
  // Keep sharing location while on a delivery (customer tracking + ETA), even if the toggle UI isn't visible.
  useLocationSharing(Boolean(me?.driver?.is_online && o))
  const [checked, setChecked] = React.useState<Record<string, boolean>>({})

  const advance = useMutation({
    mutationFn: (to: string) => rpc<OrderDetail>('update_order_status', { _order_id: o!.id, _status: to }),
    onSuccess: (_r, to) => {
      if (to === 'delivered') toast.success('Delivered! Nice work.')
      qc.invalidateQueries({ queryKey: ['driver'] })
    },
    onError: (e) => { toast.error(errorMessage(e)); q.refetch() },
  })

  if (q.isLoading) return <div className="page"><LoadingList rows={3} /></div>
  if (q.error) return <div className="page"><ErrorState error={q.error} retry={() => q.refetch()} /></div>
  if (!o) return (
    <div className="page"><EmptyState icon={Package} title="No active delivery" body="Accepted offers show up here with step-by-step pickup and drop-off."
      action={<Button asChild><Link to="/driver">See offers</Link></Button>} /></div>
  )

  const next = DRIVER_NEXT[o.status]
  const toStore = o.status === 'accepted' || o.status === 'at_store'
  const target = toStore ? { lat: o.store.lat, lng: o.store.lng } : { lat: o.delivery_lat, lng: o.delivery_lng }
  const points: MapPoint[] = [
    { lat: o.store.lat, lng: o.store.lng, kind: 'store', label: o.store.name },
    { lat: o.delivery_lat, lng: o.delivery_lng, kind: 'dest', label: 'Drop-off' },
  ]
  if (o.driver_location) points.push({ lat: o.driver_location.lat, lng: o.driver_location.lng, kind: 'driver', label: 'You', stale: o.driver_location.stale })
  const allChecked = o.items.every((i) => checked[i.id])
  const a = o.delivery_address

  return (
    <div className="page-wide pb-36">
      <PageHeader title={`Order #${o.order_number}`} subtitle={o.status_label} />
      <div className="mb-3 flex flex-wrap gap-2">
        {o.speed === 'rush' ? <Badge tone="crimson"><Zap />Rush</Badge> : <Badge tone="neutral">Standard</Badge>}
        {o.is_priority_member && <Badge tone="gold"><Crown />Member</Badge>}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <OrderMap className="h-64 sm:h-80" points={points} />
          <Card className="p-4">
            <p className="eyebrow mb-1">{toStore ? 'Pick up at' : 'Deliver to'}</p>
            {toStore ? (
              <div className="flex items-start gap-3"><Store className="mt-0.5 size-5 shrink-0" />
                <div className="min-w-0 flex-1"><p className="font-semibold">{o.store.name}</p><p className="text-sm text-ink-3">{o.store.address_line}, {o.store.city}, {o.store.state} {o.store.postal_code}</p></div>
                {o.store.phone && <Button asChild variant="outline" size="icon" aria-label="Call store"><a href={`tel:${o.store.phone}`}><Phone /></a></Button>}
              </div>
            ) : (
              <div className="flex items-start gap-3"><MapPin className="mt-0.5 size-5 shrink-0 text-crimson" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{o.customer?.full_name ?? 'Customer'}{a.label ? ` · ${a.label}` : ''}</p>
                  <p className="text-sm text-ink-3">{a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city}, {a.state} {a.postal_code}</p>
                  {a.instructions && <p className="mt-1 text-sm"><StickyNote className="mr-1 inline size-4" />{a.instructions}</p>}
                </div>
                {o.customer?.phone && <Button asChild variant="outline" size="icon" aria-label="Call customer"><a href={`tel:${o.customer.phone}`}><Phone /></a></Button>}
              </div>
            )}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button asChild variant="outline"><a href={directionsUrl(target.lat, target.lng, 'google')} target="_blank" rel="noreferrer"><Navigation />Google Maps</a></Button>
              <Button asChild variant="outline"><a href={directionsUrl(target.lat, target.lng, 'apple')} target="_blank" rel="noreferrer"><Navigation />Apple Maps</a></Button>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">Items ({o.items.reduce((n, i) => n + i.quantity, 0)})</h2>{o.status === 'at_store' && <span className="text-xs text-ink-3">Tap to check off</span>}</div>
            {o.notes && <InlineNotice tone="info" icon={StickyNote} className="mb-2">Order note: {o.notes}</InlineNotice>}
            <ul className="divide-y divide-line">
              {o.items.map((i) => (
                <li key={i.id}>
                  <button type="button" disabled={o.status !== 'at_store'} onClick={() => setChecked((c) => ({ ...c, [i.id]: !c[i.id] }))}
                    className="flex w-full items-center gap-3 py-2.5 text-left disabled:cursor-default" aria-pressed={Boolean(checked[i.id])}>
                    {o.status === 'at_store' && <span className={cn('grid size-6 shrink-0 place-items-center rounded-md border', checked[i.id] ? 'border-success bg-success text-white' : 'border-line-strong')}>{checked[i.id] && <Check className="size-4" />}</span>}
                    <ProductImage src={i.image_url} alt="" className="size-11 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{i.quantity}× {i.name}</span>
                      <span className="block text-xs text-ink-3">{i.brand}</span>
                      {i.substitution_note && <span className="mt-0.5 block text-xs font-medium text-warning">Substitution: {i.substitution_note}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          {o.earnings && (
            <Card className="p-4 text-sm">
              <h2 className="mb-1 font-semibold">Your pay for this delivery</h2>
              <p className="text-ink-3">Base {money(o.earnings.base_cents)}{o.earnings.rush_bonus_cents ? ` + rush bonus ${money(o.earnings.rush_bonus_cents)}` : ''}{o.earnings.tip_cents ? ` + tip ${money(o.earnings.tip_cents)}` : ' + any tip (100% yours)'}</p>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <ChatPanel orderId={o.id} title="Chat with customer" />
          <Card className="p-4"><StatusTimeline order={o} compact /></Card>
        </div>
      </div>

      {next && (
        <div className="safe-bottom fixed inset-x-0 bottom-[var(--spacing-nav)] z-30 border-t border-line bg-paper/95 p-3 backdrop-blur md:bottom-0">
          <div className="mx-auto max-w-lg">
            <p className="mb-1.5 text-center text-xs text-ink-3">{o.status === 'at_store' && !allChecked ? 'Check off every item before confirming pickup.' : next.hint}</p>
            <Button size="lg" block variant={next.to === 'delivered' ? 'accent' : 'primary'} loading={advance.isPending}
              disabled={o.status === 'at_store' && !allChecked} onClick={() => advance.mutate(next.to)}>{next.cta}</Button>
          </div>
        </div>
      )}
    </div>
  )
}
