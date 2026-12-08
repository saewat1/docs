import * as React from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Check, ShoppingBag } from 'lucide-react'
import { ProductImage, QuantityStepper } from '@/components/commerce'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Field, Input } from '@/components/ui/input'
import { ErrorState, LoadingPage } from '@/components/states'
import { useCart } from '@/lib/cart'
import { rpc } from '@/lib/api'
import { money } from '@/lib/format'
import { categoryLabel } from '@/lib/categories'
import type { ProductDetail } from '@/lib/types'
import { toast } from 'sonner'

export default function ProductPage() {
  const { id } = useParams()
  const { cart, add } = useCart()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['product', id, cart.storeId], queryFn: () => rpc<ProductDetail>('get_product', { _product_id: id, _store_id: cart.storeId }) })
  const inCart = cart.items.find((i) => i.product_id === id)
  const [qty, setQty] = React.useState(1)
  const [note, setNote] = React.useState('')

  if (q.isLoading) return <LoadingPage />
  if (q.error || !q.data) return <div className="page"><ErrorState error={q.error ?? new Error('Not found')} retry={() => q.refetch()} /></div>
  const p = q.data
  const maxQty = Math.max(1, Math.min(50, p.stock_qty))

  const addToCart = () => {
    add({ product_id: p.id, name: p.name, brand: p.brand, image_url: p.image_url, price_cents: p.price_cents ?? 0 }, qty, note.trim())
    toast.success(`Added ${qty} × ${p.name}`, { action: { label: 'View cart', onClick: () => navigate('/cart') } })
  }

  return (
    <div className="page pb-28 md:pb-8">
      <button onClick={() => navigate(-1)} className="mb-3 text-sm font-medium text-ink-3 hover:text-ink">← Back</button>
      <div className="grid gap-6 md:grid-cols-2">
        <ProductImage src={p.image_url} alt={p.name} className="rounded-[var(--radius-card)] border border-line bg-surface" />
        <div>
          <p className="eyebrow">{p.brand} · {categoryLabel(p.category)}</p>
          <h1 className="mt-1 text-2xl font-bold">{p.name}</h1>
          <div className="mt-3 flex items-center gap-3">
            <span className="money text-2xl font-bold">{money(p.price_cents)}</span>
            {!p.carried ? <Badge tone="neutral">Not at this store</Badge>
              : p.available ? <Badge tone="success"><Check />In stock{p.stock_qty <= 5 ? ` · ${p.stock_qty} left` : ''}</Badge>
              : <Badge tone="danger">Sold out at {cart.storeName}</Badge>}
          </div>
          <p className="mt-4 leading-relaxed text-ink-2">{p.description}</p>
          {p.available && (
            <div className="mt-5 space-y-4">
              <Field label="If it's out of stock" htmlFor="sub" hint="Optional — your courier sees this note.">
                <Input id="sub" placeholder="e.g. Any 1.5 guard is fine" value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} />
              </Field>
              <div className="fixed inset-x-0 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 border-t border-line bg-surface/95 p-3 backdrop-blur md:static md:border-0 md:bg-transparent md:p-0">
                <QuantityStepper value={qty} min={1} max={maxQty} onChange={setQty} />
                <Button size="lg" variant="accent" className="flex-1" onClick={addToCart}><ShoppingBag />Add · {money((p.price_cents ?? 0) * qty)}</Button>
              </div>
              {inCart && <p className="text-sm text-ink-3">{inCart.quantity} already in your cart.</p>}
            </div>
          )}
          {p.other_stores.length > 0 && (
            <div className="mt-6">
              <p className="eyebrow mb-2">Also available at</p>
              <ul className="divide-y divide-line rounded-xl border border-line bg-surface text-sm">
                {p.other_stores.map((s) => (
                  <li key={s.store_id} className="flex items-center justify-between px-3 py-2.5">
                    <span>{s.store_name} {!s.is_open && <span className="text-ink-4">(closed)</span>}</span>
                    <span className="money font-semibold">{money(s.price_cents)}</span>
                  </li>
                ))}
              </ul>
              <Link to="/stores" className="mt-2 inline-block text-sm font-medium text-crimson hover:underline">Change store</Link>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
