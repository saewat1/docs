import { Link } from 'react-router'
import { Plus } from 'lucide-react'
import { ProductImage, QuantityStepper } from './commerce'
import { useCart } from '@/lib/cart'
import { money } from '@/lib/format'
import type { Product } from '@/lib/types'
import { cn } from '@/lib/utils'

export function ProductCard({ p }: { p: Product }) {
  const { cart, add, setQty } = useCart()
  const inCart = cart.items.find((i) => i.product_id === p.id)
  return (
    <div className={cn('flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-2.5 shadow-[var(--shadow-card)]', !p.available && 'opacity-75')}>
      <Link to={`/product/${p.id}`} className="block">
        <ProductImage src={p.image_url} alt={p.name} />
        <p className="mt-2 text-2xs font-semibold uppercase tracking-wider text-ink-3">{p.brand}</p>
        <h3 className="line-clamp-2 min-h-10 text-sm font-semibold leading-5">{p.name}</h3>
      </Link>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="money font-bold">{money(p.price_cents)}</span>
        {!p.available ? <span className="text-xs font-semibold text-crimson">Sold out</span>
          : inCart ? <QuantityStepper size="sm" value={inCart.quantity} max={Math.min(50, p.stock_qty)} onChange={(v) => setQty(p.id, v)} label={`${p.name} quantity`} />
          : (
            <button onClick={() => add({ product_id: p.id, name: p.name, brand: p.brand, image_url: p.image_url, price_cents: p.price_cents ?? 0 })}
              className="grid size-9 place-items-center rounded-full bg-ink text-white hover:bg-ink-2" aria-label={`Add ${p.name} to cart`}>
              <Plus className="size-4" />
            </button>
          )}
      </div>
      {p.available && p.stock_qty <= 5 && <p className="mt-1 text-2xs font-medium text-warning">Only {p.stock_qty} left</p>}
    </div>
  )
}
