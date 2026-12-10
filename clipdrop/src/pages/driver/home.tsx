import * as React from 'react'
import { Link, Navigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, Crown, MapPin, Navigation, Package, Power, Radio, Store, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { PushToggle } from '@/components/push-toggle'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { useAuth } from '@/lib/auth'
import { rpc, errorMessage } from '@/lib/api'
import { useLiveInvalidate } from '@/lib/realtime'
import { LIVE_POLL_MS } from '@/lib/config'
import { km, money, relative, firstName } from '@/lib/format'
import { useLocationSharing } from '@/hooks/use-location-sharing'
import type { Offer, OrderDetail } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { useNavigate } from 'react-router'

export function useOfferActions() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const accept = useMutation({
    mutationFn: (offerId: string) => rpc('accept_offer', { _offer_id: offerId }),
    onSuccess: () => { toast.success('Delivery accepted — head to the store'); qc.invalidateQueries({ queryKey: ['driver'] }); navigate('/driver/active') },
    onError: (e) => { toast.error(errorMessage(e)); qc.invalidateQueries({ queryKey: ['driver', 'offers'] }) },
  })
  const decline = useMutation({
    mutationFn: (offerId: string) => rpc('decline_offer', { _offer_id: offerId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['driver', 'offers'] }),
  })
  return { accept, decline }
}

export function Countdown({ expiresAt }: { expiresAt: string }) {
  const [now, setNow] = React.useState(Date.now())
  React.useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000))
  return <span className={cn('tabular-nums', s <= 15 && 'text-crimson')} aria-label={`${s} seconds left`}>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>
}

export function OfferCard({ o }: { o: Offer }) {
  const { accept, decline } = useOfferActions()
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between bg-ink px-4 py-2.5 text-white">
        <div className="flex items-center gap-2 text-sm font-semibold">
          {o.speed === 'rush' ? <Badge tone="crimson"><Zap />Rush</Badge> : <Badge tone="neutral">Standard</Badge>}
          {o.is_priority_member && <Badge tone="gold"><Crown />Member</Badge>}
        </div>
        <span className="flex items-center gap-1 text-sm"><Clock className="size-4" /><Countdown expiresAt={o.expires_at} /></span>
      </div>
      <Link to={`/driver/offers/${o.offer_id}`} className="block p-4">
        <div className="flex items-end justify-between">
          <div><p className="text-sm text-ink-3">Estimated payout</p><p className="money text-3xl font-extrabold">{money(o.payout_estimate_cents)}</p><p className="text-xs text-ink-3">+ 100% of any tip</p></div>
          <div className="text-right text-sm"><p className="font-semibold">{km(Number(o.pickup_distance_km) + Number(o.delivery_distance_km))}</p><p className="text-ink-3">total trip</p></div>
        </div>
        <div className="mt-3 space-y-1.5 text-sm">
          <p className="flex items-start gap-2"><Store className="mt-0.5 size-4 shrink-0" /><span><strong>{o.store.name}</strong> · {km(o.pickup_distance_km)} away</span></p>
          <p className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-crimson" /><span>Drop-off in {o.dropoff_area.city} {o.dropoff_area.postal_code} · {km(o.delivery_distance_km)} from store</span></p>
          <p className="flex items-start gap-2"><Package className="mt-0.5 size-4 shrink-0" /><span>{o.item_count} item{o.item_count === 1 ? '' : 's'} · Order #{o.order_number}</span></p>
        </div>
      </Link>
      <div className="grid grid-cols-[1fr_2fr] gap-2 border-t border-line p-3">
        <Button variant="outline" onClick={() => decline.mutate(o.offer_id)} loading={decline.isPending} disabled={accept.isPending}>Decline</Button>
        <Button variant="accent" onClick={() => accept.mutate(o.offer_id)} loading={accept.isPending} disabled={decline.isPending}>Accept</Button>
      </div>
    </Card>
  )
}

export default function DriverHome() {
  const { me, refreshMe, session } = useAuth()
  const uid = session?.user.id
  const online = Boolean(me?.driver?.is_online)
  const qc = useQueryClient()
  const offers = useQuery({ queryKey: ['driver', 'offers'], queryFn: () => rpc<Offer[]>('driver_offers'), enabled: online, refetchInterval: online ? Math.min(LIVE_POLL_MS, 5000) : false })
  const active = useQuery({ queryKey: ['driver', 'active'], queryFn: () => rpc<OrderDetail | null>('driver_active_delivery'), refetchInterval: LIVE_POLL_MS })
  useLiveInvalidate(uid && online ? `offers:${uid}` : null, [{ table: 'order_offers', filter: `driver_id=eq.${uid}` }], [['driver', 'offers']])
  const share = useLocationSharing(online)

  const toggle = useMutation({
    mutationFn: (v: boolean) => rpc('driver_set_online', { _online: v }),
    onSuccess: async (_r, v) => { await refreshMe(); qc.invalidateQueries({ queryKey: ['driver'] }); toast(v ? "You're online — offers will appear here" : "You're offline") },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (me && !me.driver?.onboarding_complete) return <Navigate to="/driver/onboarding" replace />

  return (
    <div className="page space-y-4">
      <div>
        <p className="text-sm text-ink-3">Hi {firstName(me?.full_name) || 'there'}</p>
        <h1 className="text-2xl font-bold">{online ? 'You’re online' : 'You’re offline'}</h1>
      </div>
      <Card className={cn('flex items-center gap-4 p-4', online && 'border-success/40 bg-success-soft/50')}>
        <span className={cn('grid size-12 place-items-center rounded-full', online ? 'bg-success text-white' : 'bg-sunken text-ink-3')}><Power className="size-6" /></span>
        <div className="flex-1">
          <p className="font-semibold">{online ? 'Accepting deliveries' : 'Go online to get offers'}</p>
          <p className="text-sm text-ink-3">{online ? (share.lastSentAt ? `Location shared ${relative(new Date(share.lastSentAt).toISOString())}` : 'Waiting for your location…') : 'Your location is only shared while online.'}</p>
        </div>
        <Switch checked={online} onCheckedChange={(v) => toggle.mutate(v)} disabled={toggle.isPending} aria-label="Online" />
      </Card>
      {online && <PushToggle nudge purpose="Offers expire fast. Turn on phone alerts so you hear about them with ClipDrop in the background." />}
      {online && share.status === 'denied' && <InlineNotice tone="warning" icon={Navigation}>Location is blocked, so you won't receive offers. Allow location for this site in your browser settings, then reload.</InlineNotice>}
      {online && (share.status === 'unavailable' || share.status === 'unsupported') && <InlineNotice tone="warning" icon={Navigation}>We can't get your location right now. Offers need a fresh location — check that location services are on.</InlineNotice>}

      {active.data && (
        <Link to="/driver/active" className="block">
          <Card className="flex items-center gap-3 border-ink bg-ink p-4 text-white">
            <Package className="size-6 text-gold-soft" />
            <div className="flex-1"><p className="text-sm text-white/70">Active delivery · #{active.data.order_number}</p><p className="font-semibold">{active.data.status_label}</p></div>
            <span className="text-sm font-semibold">Open →</span>
          </Card>
        </Link>
      )}

      <section>
        <h2 className="mb-2 flex items-center gap-2 text-lg font-bold"><Radio className="size-5" />Offers</h2>
        {!online ? <EmptyState icon={Power} title="You're offline" body="Flip the switch to start receiving delivery offers near you." />
          : active.data ? <InlineNotice tone="neutral">Finish your current delivery to receive new offers.</InlineNotice>
          : offers.isLoading ? <LoadingList rows={1} />
          : offers.error ? <ErrorState error={offers.error} retry={() => offers.refetch()} />
          : !offers.data?.length ? <EmptyState icon={Radio} title="Waiting for offers" body="Stay online — new orders near you appear here automatically. Offers expire quickly, so keep this screen handy." />
          : <div className="space-y-3">{offers.data.map((o) => <OfferCard key={o.offer_id} o={o} />)}</div>}
      </section>
    </div>
  )
}
