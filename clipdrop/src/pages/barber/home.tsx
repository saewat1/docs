import { Link, useNavigate } from 'react-router'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, Crown, RotateCcw, Truck, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MemberBadge, StatusPill } from '@/components/commerce'
import { StoreBar } from '@/components/store-gate'
import { InlineNotice } from '@/components/states'
import { useAuth } from '@/lib/auth'
import { useCart } from '@/lib/cart'
import { useMyOrders, usePublicSettings } from '@/lib/hooks'
import { CATEGORIES } from '@/lib/categories'
import { firstName, money, relative } from '@/lib/format'
import { isLive } from '@/lib/status'
import { rpc, errorMessage } from '@/lib/api'
import type { Product, Speed, Store } from '@/lib/types'
import { toast } from 'sonner'

export function useReorder() {
  const { replace } = useCart()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: (orderId: string) => rpc<{ store: Store; speed: Speed; items: (Product & { quantity: number; substitution_note: string | null })[] }>('reorder_items', { _order_id: orderId }),
    onSuccess: (r) => {
      const available = r.items.filter((i) => i.available)
      if (!available.length) { toast.error('None of those items are available right now.'); return }
      replace({
        storeId: r.store.id, storeName: r.store.name, speed: r.speed, notes: '',
        items: available.map((i) => ({ product_id: i.id, name: i.name, brand: i.brand, image_url: i.image_url, price_cents: i.price_cents ?? 0,
          quantity: Math.min(i.quantity, i.stock_qty), substitution_note: i.substitution_note ?? '' })),
      })
      const skipped = r.items.length - available.length
      if (skipped) toast.warning(`${skipped} item${skipped > 1 ? 's are' : ' is'} unavailable and was left out.`)
      if (!r.store.is_open) toast.warning(`${r.store.name} is closed right now — pick another store at checkout.`)
      navigate('/checkout')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
}

export default function BarberHome() {
  const { me } = useAuth()
  const orders = useMyOrders()
  const settings = usePublicSettings()
  const reorder = useReorder()
  const live = orders.data?.find((o) => isLive(o.status))
  const last = orders.data?.find((o) => o.status === 'delivered')
  const member = me?.membership.is_active

  return (
    <div className="page space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-ink-3">Good to see you{me?.full_name ? `, ${firstName(me.full_name)}` : ''}</p>
          <h1 className="text-2xl font-bold">What does your chair need?</h1>
        </div>
        {member && <MemberBadge className="mt-1 hidden sm:inline-flex" />}
      </div>

      {live && (
        <Link to={`/orders/${live.id}`} className="block">
          <Card className="flex items-center gap-3 border-ink bg-ink p-4 text-white">
            <span className="grid size-11 place-items-center rounded-xl bg-white/10"><Truck className="size-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-white/70">Order #{live.order_number}</p>
              <p className="font-semibold">{live.status_label}</p>
            </div>
            <span className="inline-flex items-center gap-1 text-sm font-semibold">Track<ArrowRight className="size-4" /></span>
          </Card>
        </Link>
      )}

      <StoreBar />

      {last && !live && (
        <Card className="flex items-center gap-3 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Reorder your last delivery</p>
            <p className="truncate text-sm text-ink-3">{last.items_preview} · {relative(last.delivered_at)}</p>
          </div>
          <Button variant="accent" onClick={() => reorder.mutate(last.id)} loading={reorder.isPending}><RotateCcw />Reorder</Button>
        </Card>
      )}

      <section>
        <div className="mb-2 flex items-center justify-between"><h2 className="text-lg font-bold">Categories</h2><Link to="/shop" className="text-sm font-semibold text-crimson">See all</Link></div>
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 lg:grid-cols-9">
          {CATEGORIES.map((c) => (
            <Link key={c.value} to={`/shop?category=${c.value}`} className="flex flex-col items-center gap-1.5 rounded-[var(--radius-card)] border border-line bg-surface p-2.5 text-center hover:border-line-strong">
              <img src={c.image} alt="" className="aspect-square w-full rounded-lg bg-sunken object-contain" />
              <span className="text-xs font-semibold">{c.label}</span>
            </Link>
          ))}
        </div>
      </section>

      {!member && (
        <Card className="overflow-hidden border-gold/30 bg-gradient-to-br from-gold-soft to-surface p-5">
          <div className="flex items-start gap-4">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-gold text-white"><Crown className="size-5" /></span>
            <div className="flex-1">
              <h2 className="font-bold">Go Priority for {money(settings.data?.membership_price_cents ?? 499)}/month</h2>
              <ul className="mt-1 space-y-0.5 text-sm text-ink-2">
                <li>• First in line for couriers, ahead of all non-members</li>
                <li>• Delivery fee waived on every order{settings.data ? ` (save ${money(settings.data.delivery_fee_cents)})` : ''}</li>
                <li>• Message your courier from the moment you order</li>
              </ul>
              <Button asChild variant="member" size="sm" className="mt-3"><Link to="/membership">See membership</Link></Button>
            </div>
          </div>
        </Card>
      )}

      {settings.data && (
        <div className="grid grid-cols-2 gap-3 text-sm">
          <Card className="p-4"><p className="flex items-center gap-1.5 font-semibold"><Truck className="size-4" />Standard</p><p className="mt-1 text-ink-3">{member ? 'Free delivery' : `${money(settings.data.delivery_fee_cents)} delivery`}</p></Card>
          <Card className="p-4"><p className="flex items-center gap-1.5 font-semibold"><Zap className="size-4 text-crimson" />Rush</p><p className="mt-1 text-ink-3">+{money(settings.data.rush_fee_cents)} · jumps the queue</p></Card>
        </div>
      )}
      {orders.data && orders.data.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between"><h2 className="text-lg font-bold">Recent orders</h2><Link to="/orders" className="text-sm font-semibold text-crimson">History</Link></div>
          <div className="space-y-2">
            {orders.data.slice(0, 3).map((o) => (
              <Link key={o.id} to={`/orders/${o.id}`} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3">
                <div className="min-w-0"><p className="text-sm font-semibold">#{o.order_number} · {o.store.name}</p><p className="truncate text-xs text-ink-3">{o.items_preview}</p></div>
                <StatusPill status={o.status} label={o.status_label} />
              </Link>
            ))}
          </div>
        </section>
      )}
      {orders.error && <InlineNotice tone="warning">{errorMessage(orders.error)}</InlineNotice>}
    </div>
  )
}
