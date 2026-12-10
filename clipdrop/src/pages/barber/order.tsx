import * as React from 'react'
import { Link, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Car, Clock, CreditCard, Crown, Heart, Phone, Radar, ReceiptText, RotateCcw, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { ErrorState, InlineNotice, LoadingPage } from '@/components/states'
import { MemberBadge, PriceSummary, StatusPill } from '@/components/commerce'
import { StatusTimeline } from '@/components/timeline'
import { OrderMap, type MapPoint } from '@/components/order-map'
import { ChatPanel } from '@/components/chat'
import { PaymentForm } from '@/components/payment'
import { useReorder } from './home'
import { callFunction, errorMessage, rpc } from '@/lib/api'
import { useLiveInvalidate } from '@/lib/realtime'
import { LIVE_POLL_MS } from '@/lib/config'
import { dateTime, money, relative, time } from '@/lib/format'
import { isActive, isLive, PAYMENT_LABEL } from '@/lib/status'
import type { OrderDetail, PaymentInit } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

export default function OrderTracking() {
  const { id } = useParams()
  const qc = useQueryClient()
  const key = ['order', id]
  const q = useQuery({
    queryKey: key, queryFn: () => rpc<OrderDetail>('get_order', { _order_id: id }),
    refetchInterval: (query) => (query.state.data && isLive(query.state.data.status) ? LIVE_POLL_MS : false),
  })
  const o = q.data
  useLiveInvalidate(id ? `order:${id}` : null, [
    { table: 'orders', filter: `id=eq.${id}` },
    ...(o?.driver_location && o.driver?.id ? [{ table: 'driver_locations', filter: `driver_id=eq.${o.driver.id}` }] : []),
  ], [key])
  const reorder = useReorder()
  const [pay, setPay] = React.useState<PaymentInit | null>(null)
  const [cancelOpen, setCancelOpen] = React.useState(false)

  const startPayment = useMutation({
    mutationFn: () => callFunction<PaymentInit>('create-order-payment', { order_id: id }),
    onSuccess: setPay, onError: (e) => toast.error(errorMessage(e)),
  })
  const cancel = useMutation({
    mutationFn: () => rpc('cancel_order', { _order_id: id, _reason: 'Cancelled by customer' }),
    onSuccess: () => { setCancelOpen(false); toast.success('Order cancelled. You were not charged.'); qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['my-orders'] }) },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (q.isLoading) return <LoadingPage />
  if (q.error || !o) return <div className="page"><ErrorState error={q.error ?? new Error('Order not found')} retry={() => q.refetch()} /></div>

  const points: MapPoint[] = [
    { lat: o.store.lat, lng: o.store.lng, kind: 'store', label: o.store.name },
    { lat: o.delivery_lat, lng: o.delivery_lng, kind: 'dest', label: 'Your shop' },
    ...(o.driver_location ? [{ lat: o.driver_location.lat, lng: o.driver_location.lng, kind: 'driver' as const, label: 'Courier', stale: o.driver_location.stale }] : []),
  ]
  const needsPayment = o.status === 'pending' && ['unpaid', 'processing', 'failed'].includes(o.payment_status ?? '')

  return (
    <div className="page space-y-4 lg:max-w-6xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Link to="/orders" className="text-sm font-medium text-ink-3 hover:text-ink">← Orders</Link>
          <h1 className="mt-1 text-2xl font-bold">Order #{o.order_number}</h1>
          <p className="text-sm text-ink-3">{o.store.name} · placed {relative(o.created_at)}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <StatusPill status={o.status} label={o.status_label} />
          {o.speed === 'rush' && <Badge tone="crimson"><Zap />Rush</Badge>}
          {o.is_priority_member && <MemberBadge compact />}
        </div>
      </div>

      {/* Phone: one column. Desktop: live tracking on the left, progress + chat pinned on the right. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
      <div className="min-w-0 space-y-4">
      {isActive(o.status) && o.eta && (
        <Card className="flex items-center gap-4 border-ink bg-ink p-4 text-white">
          <Clock className="size-6 text-gold-soft" />
          <div className="flex-1">
            <p className="text-sm text-white/70">Estimated arrival</p>
            <p className="text-2xl font-bold">{o.eta.minutes} min <span className="text-sm font-medium text-white/70">· around {time(new Date(Date.now() + o.eta.minutes * 60_000).toISOString())}</span></p>
            <p className="text-xs text-white/60">Estimate based on distance and typical speed{o.eta.location_stale ? ' · courier location is out of date' : ''}.</p>
          </div>
        </Card>
      )}

      {needsPayment && (
        <Card className="p-4">
          <h2 className="font-semibold">{o.payment_status === 'failed' ? 'Payment didn’t go through' : 'Finish payment to send your order'}</h2>
          <p className="mt-1 text-sm text-ink-3">{o.payment_error ?? 'Couriers are only dispatched once payment is authorized.'}</p>
          <div className="mt-3 flex gap-2">
            <Button variant="accent" onClick={() => startPayment.mutate()} loading={startPayment.isPending}><CreditCard />{o.payment_status === 'failed' ? 'Try again' : 'Pay'} {money(o.pricing?.total_cents)}</Button>
            {o.can_cancel && <Button variant="outline" onClick={() => setCancelOpen(true)}>Cancel order</Button>}
          </div>
        </Card>
      )}

      {o.status === 'searching' && (
        <Card className="flex items-start gap-4 p-4">
          <div className="relative grid size-12 shrink-0 place-items-center">
            <span className="absolute inset-0 animate-[var(--animate-pulse-ring)] rounded-full bg-info/30" aria-hidden />
            <span className="relative grid size-10 place-items-center rounded-full bg-info text-white"><Radar className="size-5" /></span>
          </div>
          <div className="flex-1">
            <h2 className="font-semibold">Finding your courier</h2>
            <p className="mt-0.5 text-sm text-ink-2" aria-live="polite">{o.dispatch?.note ?? 'Looking for a nearby courier…'}</p>
            {o.is_priority_member && <p className="mt-1 flex items-center gap-1 text-xs font-medium text-gold-strong"><Crown className="size-3.5" />Priority Member: you're ahead of all non-member orders.</p>}
            {o.can_cancel && <Button size="sm" variant="ghost" className="mt-2 -ml-3" onClick={() => setCancelOpen(true)}><Ban />Cancel order</Button>}
          </div>
        </Card>
      )}

      {o.status === 'cancelled' && (
        <InlineNotice tone="neutral" icon={Ban}><strong>Cancelled</strong> {o.cancelled_at && `· ${dateTime(o.cancelled_at)}`}<br />{o.cancel_reason}
          {o.payment_status && <span className="mt-1 block text-ink-3">Payment: {PAYMENT_LABEL[o.payment_status]}</span>}</InlineNotice>
      )}

      {(isActive(o.status) || o.status === 'searching') && <OrderMap points={points} route={isActive(o.status)} className="lg:h-[26rem]" />}

      {o.driver && (
        <Card className="flex items-center gap-3 p-4">
          <span className="grid size-12 place-items-center rounded-full bg-sunken"><Car className="size-6" /></span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{o.driver.first_name ?? 'Your courier'}</p>
            <p className="truncate text-sm text-ink-3 capitalize">{o.driver.vehicle_description ?? o.driver.vehicle_type.replace('_', ' ')}</p>
            {o.driver_location?.stale && <p className="text-xs text-warning">Location last updated {relative(o.driver_location.updated_at)}</p>}
          </div>
          {o.driver.phone && <Button asChild variant="outline" size="icon" aria-label="Call courier"><a href={`tel:${o.driver.phone}`}><Phone /></a></Button>}
        </Card>
      )}

      {o.status === 'delivered' && <TipCard order={o} onDone={() => q.refetch()} />}

      </div>

      <aside className="grid min-w-0 gap-4 md:grid-cols-2 lg:sticky lg:top-20 lg:row-span-2 lg:grid-cols-1" aria-label="Progress and messages">
        <Card className="p-4">
          <h2 className="mb-3 font-semibold">Progress</h2>
          {o.status === 'pending' ? <p className="text-sm text-ink-3">Waiting for payment.</p> : <StatusTimeline order={o} />}
        </Card>
        {o.chat.can_read && <ChatPanel orderId={o.id} title={o.driver ? `Chat with ${o.driver.first_name ?? 'courier'}` : 'Messages'} />}
      </aside>

      <Card className="min-w-0 p-4 lg:col-start-1">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Items</h2>
          <Link to={`/orders/${o.id}/receipt`} className="inline-flex items-center gap-1 text-sm font-semibold text-crimson"><ReceiptText className="size-4" />Receipt</Link>
        </div>
        <ul className="divide-y divide-line text-sm">
          {o.items.map((i) => (
            <li key={i.id} className="flex justify-between gap-3 py-2">
              <span className="min-w-0"><span className="font-medium">{i.quantity} × {i.name}</span>{i.substitution_note && <span className="block text-xs text-ink-3">Sub: {i.substitution_note}</span>}</span>
              <span className="money">{money(i.line_total_cents)}</span>
            </li>
          ))}
        </ul>
        {o.pricing && <div className="mt-2 border-t border-line pt-2"><PriceSummary p={o.pricing} /></div>}
        {o.payment_status && <p className="mt-2 text-xs text-ink-3">Payment: {PAYMENT_LABEL[o.payment_status]}</p>}
        {['delivered', 'cancelled'].includes(o.status) && (
          <Button variant="outline" block className="mt-3" onClick={() => reorder.mutate(o.id)} loading={reorder.isPending}><RotateCcw />Reorder these items</Button>
        )}
      </Card>
      </div>

      <Dialog open={!!pay} onOpenChange={(v) => !v && setPay(null)}>
        <DialogContent title="Payment" description={pay ? `Total ${money(pay.amount_cents)}` : undefined}>
          {pay && <PaymentForm init={pay} kind="order" onPaid={() => { setPay(null); toast.success('Payment confirmed — finding your courier'); q.refetch() }} />}
        </DialogContent>
      </Dialog>
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent title="Cancel this order?" description="Your card hold is released and you won't be charged.">
          <div className="flex gap-2">
            <Button variant="outline" block onClick={() => setCancelOpen(false)}>Keep order</Button>
            <Button variant="danger" block onClick={() => cancel.mutate()} loading={cancel.isPending}>Cancel order</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const PRESETS = [200, 500, 1000, 1500]

function TipCard({ order, onDone }: { order: OrderDetail; onDone: () => void }) {
  const [amount, setAmount] = React.useState<number | null>(500)
  const [custom, setCustom] = React.useState('')
  const [init, setInit] = React.useState<PaymentInit | null>(null)
  const start = useMutation({
    mutationFn: (cents: number) => callFunction<PaymentInit>('create-tip-payment', { order_id: order.id, amount_cents: cents }),
    onSuccess: setInit, onError: (e) => toast.error(errorMessage(e)),
  })
  if (order.tip?.status === 'confirmed') {
    return <InlineNotice tone="success" icon={Heart}>You tipped {money(order.tip.amount_cents)} — 100% goes to {order.driver?.first_name ?? 'your courier'}. Thank you!</InlineNotice>
  }
  if (!order.can_tip) return null
  const customCents = Math.round(Number(custom) * 100)
  const chosen = custom ? customCents : amount
  const valid = chosen != null && chosen >= 100 && chosen <= 20000
  return (
    <Card className="p-4">
      <h2 className="flex items-center gap-2 font-semibold"><Heart className="size-4 text-crimson" />Tip {order.driver?.first_name ?? 'your courier'}</h2>
      <p className="mt-0.5 text-sm text-ink-3">100% of your tip goes to your courier.</p>
      <div className="mt-3 grid grid-cols-4 gap-2" role="radiogroup" aria-label="Tip amount">
        {PRESETS.map((c) => (
          <button key={c} role="radio" aria-checked={!custom && amount === c} onClick={() => { setAmount(c); setCustom('') }}
            className={cn('h-12 rounded-xl border text-sm font-bold', !custom && amount === c ? 'border-ink bg-ink text-white' : 'border-line bg-surface hover:border-line-strong')}>{money(c).replace('.00', '')}</button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <label htmlFor="custom-tip" className="sr-only">Custom tip in dollars</label>
        <div className="relative flex-1">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3">$</span>
          <Input id="custom-tip" inputMode="decimal" placeholder="Custom amount" className="pl-7" value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))} />
        </div>
        <Button variant="accent" disabled={!valid} loading={start.isPending} onClick={() => chosen && start.mutate(chosen)}>Tip {valid ? money(chosen) : ''}</Button>
      </div>
      {custom && !valid && <p className="mt-1 text-xs text-crimson">Tips can be $1 to $200.</p>}
      <Dialog open={!!init} onOpenChange={(v) => !v && setInit(null)}>
        <DialogContent title="Add a tip" description={init ? `${money(init.amount_cents)} for ${order.driver?.first_name ?? 'your courier'}` : undefined}>
          {init && <PaymentForm init={init} kind="tip" cta={`Send ${money(init.amount_cents)} tip`} onPaid={() => { setInit(null); toast.success('Thanks! Your tip is on its way.'); setTimeout(onDone, 300) }} />}
        </DialogContent>
      </Dialog>
    </Card>
  )
}
