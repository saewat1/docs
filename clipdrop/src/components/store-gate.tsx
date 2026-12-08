import { Link } from 'react-router'
import { Clock, MapPin, Store as StoreIcon } from 'lucide-react'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { useCart } from '@/lib/cart'
import { useStores } from '@/lib/hooks'
import type { Store } from '@/lib/types'
import { dayName, formatHour, km } from '@/lib/format'
import { cn } from '@/lib/utils'

export function todaysHours(s: Store) {
  const d = new Date().getDay()
  const h = s.hours.find((x) => x.day_of_week === d)
  if (!h) return 'Closed today'
  if (h.open_time === '00:00' && h.close_time === '24:00') return 'Open 24 hours'
  return `${formatHour(h.open_time)} – ${formatHour(h.close_time)}`
}

export function hoursTable(s: Store) {
  return [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const h = s.hours.find((x) => x.day_of_week === d)
    return { day: dayName(d), text: !h ? 'Closed' : h.open_time === '00:00' && h.close_time === '24:00' ? '24 hours' : `${formatHour(h.open_time)} – ${formatHour(h.close_time)}` }
  })
}

/** Compact "shopping from" bar with a change link. */
export function StoreBar({ className }: { className?: string }) {
  const { cart } = useCart()
  const stores = useStores()
  const store = stores.data?.find((s) => s.id === cart.storeId)
  return (
    <div className={cn('flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3', className)}>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken"><StoreIcon className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-2xs font-semibold uppercase tracking-wider text-ink-3">Shopping from</p>
        {store ? (
          <p className="flex items-center gap-2 truncate text-sm font-semibold">{store.name}
            <Badge tone={store.is_open ? 'success' : 'danger'}>{store.is_open ? 'Open' : 'Closed'}</Badge></p>
        ) : <p className="text-sm font-semibold">{cart.storeId ? cart.storeName : 'No store selected'}</p>}
      </div>
      <Button asChild size="sm" variant="outline"><Link to="/stores">{cart.storeId ? 'Change' : 'Choose'}</Link></Button>
    </div>
  )
}

export function StoreCard({ s, selected, onSelect }: { s: Store; selected?: boolean; onSelect?: () => void }) {
  return (
    <div className={cn('flex gap-3 rounded-[var(--radius-card)] border bg-surface p-3 shadow-[var(--shadow-card)]', selected ? 'border-ink ring-1 ring-ink' : 'border-line')}>
      <img src={s.image_url ?? '/stores/storefront-charcoal.svg'} alt="" className="size-20 shrink-0 rounded-xl object-cover" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="truncate font-semibold">{s.name}</h3>
          <Badge tone={s.is_open ? 'success' : 'danger'}>{s.is_open ? 'Open' : 'Closed'}</Badge>
        </div>
        <p className="mt-0.5 flex items-center gap-1 truncate text-sm text-ink-3"><MapPin className="size-3.5 shrink-0" />{s.address_line}, {s.city}{s.distance_km != null && ` · ${km(s.distance_km)}`}</p>
        <p className="mt-0.5 flex items-center gap-1 text-sm text-ink-3"><Clock className="size-3.5" />{todaysHours(s)} · {s.product_count} items</p>
        {onSelect && (
          <Button size="sm" variant={selected ? 'subtle' : 'primary'} className="mt-2" onClick={onSelect} disabled={selected} aria-pressed={selected}>
            {selected ? 'Selected' : 'Shop this store'}
          </Button>
        )}
      </div>
    </div>
  )
}
