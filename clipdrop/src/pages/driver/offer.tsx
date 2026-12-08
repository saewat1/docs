import { Link, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Clock, Crown, MapPin, Package, Store, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, LoadingList } from '@/components/states'
import { OrderMap } from '@/components/order-map'
import { PriceRow } from '@/components/commerce'
import { rpc } from '@/lib/api'
import { km, money } from '@/lib/format'
import type { Offer } from '@/lib/types'
import { Countdown, useOfferActions } from './home'

export default function DriverOffer() {
  const { offerId } = useParams()
  const offers = useQuery({ queryKey: ['driver', 'offers'], queryFn: () => rpc<Offer[]>('driver_offers'), refetchInterval: 5000 })
  const { accept, decline } = useOfferActions()
  const o = offers.data?.find((x) => x.offer_id === offerId)
  if (offers.isLoading) return <div className="page"><LoadingList rows={2} /></div>
  if (offers.error) return <div className="page"><ErrorState error={offers.error} retry={() => offers.refetch()} /></div>
  if (!o) return <div className="page"><EmptyState icon={Clock} title="This offer is no longer available" body="It expired, was withdrawn, or another courier accepted it first." action={<Button asChild variant="outline"><Link to="/driver">Back to offers</Link></Button>} /></div>
  const total = Number(o.pickup_distance_km) + Number(o.delivery_distance_km)
  return (
    <div className="page space-y-4 pb-36">
      <PageHeader back="/driver" title={`Order #${o.order_number}`} subtitle={<span className="flex items-center gap-1"><Clock className="size-4" />Offer expires in <Countdown expiresAt={o.expires_at} /></span>} />
      <div className="flex flex-wrap gap-2">
        {o.speed === 'rush' ? <Badge tone="crimson"><Zap />Rush delivery</Badge> : <Badge tone="neutral">Standard delivery</Badge>}
        {o.is_priority_member && <Badge tone="gold"><Crown />Priority member</Badge>}
      </div>
      <OrderMap className="h-56" points={[{ lat: o.store.lat, lng: o.store.lng, kind: 'store', label: o.store.name }]} route={false} />
      <Card className="space-y-3 p-4 text-sm">
        <p className="flex items-start gap-2"><Store className="mt-0.5 size-4 shrink-0" /><span><strong>Pick up:</strong> {o.store.name}, {o.store.address_line}, {o.store.city} · {km(o.pickup_distance_km)} from you</span></p>
        <p className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-crimson" /><span><strong>Drop off:</strong> {o.dropoff_area.city} {o.dropoff_area.postal_code} · {km(o.delivery_distance_km)} from the store. The exact address is shown after you accept.</span></p>
        <p className="flex items-start gap-2"><Package className="mt-0.5 size-4 shrink-0" /><span>{o.item_count} item{o.item_count === 1 ? '' : 's'} · about {km(total)} total</span></p>
      </Card>
      <Card className="p-4">
        <h2 className="mb-2 font-semibold">Estimated payout</h2>
        <PriceRow label={o.speed === 'rush' ? 'Base pay + rush bonus' : 'Base pay'} value={money(o.payout_estimate_cents)} />
        <PriceRow label="Tips" value="100% yours" muted />
        <PriceRow label="Estimate" value={money(o.payout_estimate_cents)} strong />
        <p className="mt-2 text-xs text-ink-3">Pay terms are set by ClipDrop and may change. Tips are added after the customer's payment confirms.</p>
      </Card>
      <div className="safe-bottom fixed inset-x-0 bottom-[var(--spacing-nav)] z-30 border-t border-line bg-paper/95 p-3 backdrop-blur md:bottom-0">
        <div className="mx-auto grid max-w-lg grid-cols-[1fr_2fr] gap-2">
          <Button size="lg" variant="outline" onClick={() => decline.mutate(o.offer_id)} loading={decline.isPending} disabled={accept.isPending}>Decline</Button>
          <Button size="lg" variant="accent" onClick={() => accept.mutate(o.offer_id)} loading={accept.isPending} disabled={decline.isPending}>Accept delivery</Button>
        </div>
      </div>
    </div>
  )
}
