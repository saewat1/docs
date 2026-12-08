import { Link } from 'react-router'
import { ShoppingBag, Trash2, Zap, Truck } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Segmented } from '@/components/ui/tabs'
import { EmptyState } from '@/components/states'
import { ProductImage, QuantityStepper, PriceRow } from '@/components/commerce'
import { StoreBar } from '@/components/store-gate'
import { useCart } from '@/lib/cart'
import { money } from '@/lib/format'

export default function CartPage() {
  const { cart, setQty, remove, setNote, setSpeed, setNotes, estimateCents, count } = useCart()
  if (!cart.items.length) {
    return (
      <div className="page">
        <PageHeader title="Your cart" />
        <EmptyState icon={ShoppingBag} title="Your cart is empty" body="Add clippers, blades, disinfectant and more — we'll bring them to your chair."
          action={<Button asChild><Link to="/shop">Browse supplies</Link></Button>} />
      </div>
    )
  }
  return (
    <div className="page pb-36 md:pb-8">
      <PageHeader title="Your cart" subtitle={`${count} item${count === 1 ? '' : 's'}`} />
      <StoreBar className="mb-4" />
      <ul className="space-y-3">
        {cart.items.map((i) => (
          <li key={i.product_id} className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
            <div className="flex gap-3">
              <ProductImage src={i.image_url} alt={i.name} className="size-16 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-2xs font-semibold uppercase tracking-wider text-ink-3">{i.brand}</p>
                <p className="truncate text-sm font-semibold">{i.name}</p>
                <p className="money text-sm text-ink-2">{money(i.price_cents)} each</p>
              </div>
              <button onClick={() => remove(i.product_id)} className="grid size-9 place-items-center rounded-full text-ink-3 hover:bg-sunken hover:text-crimson" aria-label={`Remove ${i.name}`}><Trash2 className="size-4" /></button>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <QuantityStepper size="sm" value={i.quantity} min={1} onChange={(v) => setQty(i.product_id, v)} label={`${i.name} quantity`} />
              <label className="sr-only" htmlFor={`note-${i.product_id}`}>Substitution note for {i.name}</label>
              <Input id={`note-${i.product_id}`} className="h-9 text-sm" placeholder="Substitution note (optional)" value={i.substitution_note} onChange={(e) => setNote(i.product_id, e.target.value)} />
            </div>
          </li>
        ))}
      </ul>
      <section className="mt-5 space-y-3">
        <h2 className="text-sm font-semibold">Delivery speed</h2>
        <Segmented label="Delivery speed" value={cart.speed} onChange={setSpeed} options={[
          { value: 'standard', label: <span className="inline-flex items-center gap-1.5"><Truck className="size-4" />Standard</span> },
          { value: 'rush', label: <span className="inline-flex items-center gap-1.5"><Zap className="size-4 text-crimson" />Rush</span> },
        ]} />
        <label htmlFor="notes" className="block text-sm font-semibold">Notes for the order</label>
        <Textarea id="notes" rows={2} placeholder="e.g. Call when outside — I'm with a client" value={cart.notes} onChange={(e) => setNotes(e.target.value)} />
      </section>
      <div className="fixed inset-x-0 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 p-3 backdrop-blur md:static md:mt-6 md:rounded-[var(--radius-card)] md:border md:p-4">
        <div className="mx-auto max-w-3xl">
          <PriceRow label="Items (estimate)" value={money(estimateCents)} />
          <p className="mb-2 text-xs text-ink-3">Fees, tax and live prices are confirmed at checkout.</p>
          <Button asChild size="lg" block><Link to="/checkout">Checkout</Link></Button>
        </div>
      </div>
    </div>
  )
}
