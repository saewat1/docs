import * as React from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Crown, MapPin, Plus, ShoppingBag, Truck, Zap } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Segmented } from '@/components/ui/tabs'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { PriceSummary } from '@/components/commerce'
import { StoreBar } from '@/components/store-gate'
import { AddressForm } from '@/components/address-form'
import { PaymentForm } from '@/components/payment'
import { Skeleton } from '@/components/ui/skeleton'
import { useCart } from '@/lib/cart'
import { useAddresses, usePublicSettings } from '@/lib/hooks'
import { callFunction, errorMessage, rpc } from '@/lib/api'
import { money } from '@/lib/format'
import { uuid, cn } from '@/lib/utils'
import type { PaymentInit, Quote } from '@/lib/types'
import { toast } from 'sonner'

export default function Checkout() {
  const { cart, setSpeed, setQty, remove, clear } = useCart()
  const addresses = useAddresses()
  const settings = usePublicSettings()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [addressId, setAddressId] = React.useState<string | null>(null)
  const [addOpen, setAddOpen] = React.useState(false)
  const [payment, setPayment] = React.useState<{ orderId: string; init: PaymentInit } | null>(null)
  const paidRef = React.useRef(false)

  const def = addresses.data?.find((a) => a.is_default) ?? addresses.data?.[0]
  const selected = addresses.data?.find((a) => a.id === addressId) ?? def
  const items = cart.items.map((i) => ({ product_id: i.product_id, quantity: i.quantity, substitution_note: i.substitution_note || null }))
  const itemsKey = JSON.stringify(items)

  const quote = useQuery({
    queryKey: ['quote', cart.storeId, itemsKey, cart.speed],
    queryFn: () => rpc<Quote>('quote_order', { _store_id: cart.storeId, _items: items, _speed: cart.speed }),
    enabled: Boolean(cart.storeId && items.length),
  })

  // One idempotency key per distinct checkout attempt: retries/double-taps never create duplicate orders.
  const attemptKey = React.useMemo(() => uuid(), [itemsKey, cart.speed, selected?.id, cart.storeId])

  const place = useMutation({
    mutationFn: async () => {
      const order = await rpc<{ order_id: string }>('create_order', {
        _store_id: cart.storeId, _address_id: selected!.id, _speed: cart.speed, _items: items,
        _notes: cart.notes || null, _idempotency_key: attemptKey,
      })
      clear() // items are now reserved on the order
      qc.invalidateQueries({ queryKey: ['my-orders'] })
      try {
        const init = await callFunction<PaymentInit>('create-order-payment', { order_id: order.order_id })
        return { orderId: order.order_id, init }
      } catch (e) {
        // The order exists (items reserved) — never strand it: send the barber to the order page to retry payment.
        toast.error(errorMessage(e), { description: 'Your order is saved. You can finish payment from the order page.' })
        navigate(`/orders/${order.order_id}`)
        return null
      }
    },
    onSuccess: (p) => { if (p) setPayment(p) },
    onError: (e) => { toast.error(errorMessage(e)); qc.invalidateQueries({ queryKey: ['quote'] }) },
  })

  // Rendered in both branches: the cart is cleared as soon as the order is created, before payment.
  const paymentDialog = (
    <Dialog open={!!payment} onOpenChange={(o) => {
    if (!o && payment && !paidRef.current) {
      toast('Order saved — finish payment from the order page.', { description: 'Unpaid orders are released after 30 minutes.' })
      navigate(`/orders/${payment.orderId}`)
    }
    if (!o) setPayment(null)
  }}>
    <DialogContent title="Payment" description={payment ? `Total ${money(payment.init.amount_cents)}` : undefined}>
      {payment && <PaymentForm init={payment.init} kind="order" onPaid={() => {
        paidRef.current = true
        toast.success('Payment confirmed — finding your courier')
        navigate(`/orders/${payment.orderId}`, { replace: true })
      }} />}
    </DialogContent>
  </Dialog>
  )

  if (!cart.storeId || !cart.items.length) {
    return (
      <div className="page">
        <PageHeader title="Checkout" />
        {payment ? <LoadingList rows={2} /> : <EmptyState icon={ShoppingBag} title="Nothing to check out" body="Your cart is empty." action={<Button asChild><Link to="/shop">Shop supplies</Link></Button>} />}
        {paymentDialog}
      </div>
    )
  }

  const q = quote.data
  const blockers = [
    !selected && 'Add a delivery address.',
    q && !q.store_open && 'This store is closed right now.',
    q && q.issues.length > 0 && 'Some items need attention.',
  ].filter(Boolean) as string[]

  return (
    <div className="page pb-40 md:pb-8">
      <PageHeader title="Checkout" back="/cart" />
      <div className="space-y-4">
        <StoreBar />
        {q && !q.store_open && <InlineNotice tone="warning" icon={AlertTriangle}>{cart.storeName} is closed right now. <Link to="/stores" className="font-semibold underline">Choose an open store</Link> (your cart will be cleared).</InlineNotice>}

        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold"><MapPin className="size-4" />Deliver to</h2>
            <Button size="sm" variant="ghost" onClick={() => setAddOpen(true)}><Plus />New</Button>
          </div>
          {addresses.isLoading ? <Skeleton className="h-14" /> : addresses.error ? <ErrorState error={addresses.error} retry={() => addresses.refetch()} />
            : !addresses.data?.length ? <Button variant="outline" block onClick={() => setAddOpen(true)}><Plus />Add your shop address</Button>
            : (
              <div className="space-y-2" role="radiogroup" aria-label="Delivery address">
                {addresses.data.map((a) => (
                  <button key={a.id} role="radio" aria-checked={selected?.id === a.id} onClick={() => setAddressId(a.id)}
                    className={cn('flex w-full items-start gap-3 rounded-xl border p-3 text-left', selected?.id === a.id ? 'border-ink bg-sunken/60' : 'border-line hover:border-line-strong')}>
                    <span className={cn('mt-1 grid size-4 shrink-0 place-items-center rounded-full border-2', selected?.id === a.id ? 'border-ink' : 'border-line-strong')}>
                      {selected?.id === a.id && <span className="size-2 rounded-full bg-ink" />}
                    </span>
                    <span className="min-w-0 text-sm"><span className="font-semibold">{a.label}</span> · {a.line1}{a.line2 ? `, ${a.line2}` : ''}<span className="block text-ink-3">{a.city}, {a.state} {a.postal_code}</span></span>
                  </button>
                ))}
              </div>
            )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-2 font-semibold">Delivery speed</h2>
          <Segmented label="Delivery speed" value={cart.speed} onChange={setSpeed} options={[
            { value: 'standard', label: <span className="inline-flex items-center gap-1.5"><Truck className="size-4" />Standard</span> },
            { value: 'rush', label: <span className="inline-flex items-center gap-1.5"><Zap className="size-4 text-crimson" />Rush{settings.data ? ` +${money(settings.data.rush_fee_cents)}` : ''}</span> },
          ]} />
          <p className="mt-2 text-xs text-ink-3">{cart.speed === 'rush' ? 'Rush orders are offered to couriers before Standard orders in your membership tier.' : 'Standard delivery from the nearest available courier.'}</p>
        </Card>

        <Card className="p-4">
          <h2 className="mb-2 font-semibold">Order summary</h2>
          {quote.isLoading ? <div className="space-y-2"><Skeleton className="h-4" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-6" /></div>
            : quote.error ? <ErrorState error={quote.error} retry={() => quote.refetch()} />
            : q && (
              <>
                {q.issues.length > 0 && (
                  <div className="mb-3 space-y-2">
                    {q.issues.map((i) => (
                      <InlineNotice key={i.product_id} tone="warning" icon={AlertTriangle}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span><strong>{i.name}</strong> — {i.issue === 'insufficient_stock' ? `only ${i.available_qty} left` : i.issue === 'not_carried' ? 'not sold at this store' : 'sold out'}</span>
                          <span className="flex gap-1.5">
                            {i.issue === 'insufficient_stock' && <Button size="sm" variant="outline" onClick={() => setQty(i.product_id, i.available_qty)}>Use {i.available_qty}</Button>}
                            <Button size="sm" variant="outline" onClick={() => remove(i.product_id)}>Remove</Button>
                          </span>
                        </div>
                      </InlineNotice>
                    ))}
                  </div>
                )}
                <ul className="mb-3 space-y-1 text-sm">
                  {q.lines.map((l) => (
                    <li key={l.product_id} className="flex justify-between gap-3"><span className="truncate">{l.quantity} × {l.name}</span><span className="money">{money(l.line_total_cents)}</span></li>
                  ))}
                </ul>
                <div className="border-t border-line pt-2"><PriceSummary p={q} listDeliveryFee={q.delivery_fee_list_cents} /></div>
                {q.is_priority_member
                  ? <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-gold-strong"><Crown className="size-3.5" />Priority Member: delivery fee waived and first in line.</p>
                  : <p className="mt-2 text-xs text-ink-3"><Link to="/membership" className="font-semibold text-gold-strong hover:underline">Priority Members</Link> skip the {money(q.delivery_fee_list_cents)} delivery fee.</p>}
              </>
            )}
        </Card>
      </div>

      <div className="fixed inset-x-0 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 p-3 backdrop-blur md:static md:mt-5 md:border-0 md:bg-transparent md:p-0">
        <div className="mx-auto max-w-3xl">
          {blockers.length > 0 && q && <p className="mb-2 text-center text-xs font-medium text-crimson">{blockers[0]}</p>}
          <Button size="lg" variant="accent" block loading={place.isPending} disabled={!q || blockers.length > 0 || quote.isFetching}
            onClick={() => place.mutate()}>
            {q ? `Place order · ${money(q.total_cents)}` : 'Place order'}
          </Button>
          <p className="mt-1.5 text-center text-2xs text-ink-3">Your card is held now and charged after delivery. Cancel free until a courier accepts.</p>
        </div>
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent title="Add delivery address">
          <AddressForm onSaved={(a) => { setAddressId(a.id); setAddOpen(false) }} />
        </DialogContent>
      </Dialog>

      {paymentDialog}
    </div>
  )
}
