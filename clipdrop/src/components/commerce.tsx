import * as React from 'react'
import { Crown, Minus, Plus, Package } from 'lucide-react'
import { Badge } from './ui/badge'
import { money, percent } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { OrderStatus } from '@/lib/types'
import { statusTone } from '@/lib/status'

export function ProductImage({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
  const [failed, setFailed] = React.useState(false)
  return (
    <div className={cn('relative grid aspect-square place-items-center overflow-hidden rounded-xl bg-sunken', className)}>
      {src && !failed
        ? <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className="size-full object-contain" />
        : <Package className="size-1/3 text-ink-4" aria-label={alt} />}
    </div>
  )
}

export function MemberBadge({ className, compact }: { className?: string; compact?: boolean }) {
  return <Badge tone="gold" className={className}><Crown />{compact ? 'Member' : 'Priority Member'}</Badge>
}

export function StatusPill({ status, label }: { status: OrderStatus; label: string }) {
  return <Badge tone={statusTone(status) as never}>{label}</Badge>
}

export function QuantityStepper({ value, onChange, min = 0, max = 50, size = 'md', label = 'Quantity' }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; size?: 'sm' | 'md'; label?: string
}) {
  const btn = size === 'sm' ? 'size-8' : 'size-11'
  return (
    <div className="inline-flex items-center rounded-[var(--radius-control)] border border-line bg-surface" role="group" aria-label={label}>
      <button type="button" className={cn(btn, 'grid place-items-center rounded-l-[var(--radius-control)] text-ink hover:bg-sunken disabled:opacity-40')}
        onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label="Decrease quantity"><Minus className="size-4" /></button>
      <span className="min-w-8 text-center text-sm font-semibold tabular-nums" aria-live="polite">{value}</span>
      <button type="button" className={cn(btn, 'grid place-items-center rounded-r-[var(--radius-control)] text-ink hover:bg-sunken disabled:opacity-40')}
        onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label="Increase quantity"><Plus className="size-4" /></button>
    </div>
  )
}

export function PriceRow({ label, value, muted, strong, note }: { label: React.ReactNode; value: React.ReactNode; muted?: boolean; strong?: boolean; note?: React.ReactNode }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3 py-1', strong ? 'text-base font-bold' : 'text-sm', muted && 'text-ink-3')}>
      <span>{label}{note && <span className="ml-1.5 text-xs font-medium text-gold-strong">{note}</span>}</span>
      <span className="money">{value}</span>
    </div>
  )
}

export function PriceSummary({ p, listDeliveryFee }: {
  p: { subtotal_cents: number; delivery_fee_cents: number; delivery_fee_waived: boolean; rush_fee_cents: number; tax_rate_bps: number; tax_cents: number; total_cents: number }
  listDeliveryFee?: number
}) {
  return (
    <div>
      <PriceRow label="Subtotal" value={money(p.subtotal_cents)} />
      {p.delivery_fee_waived
        ? <PriceRow label="Delivery fee" note="Waived for members"
            value={<span><s className="mr-1.5 text-ink-4">{listDeliveryFee ? money(listDeliveryFee) : ''}</s>{money(0)}</span>} />
        : <PriceRow label="Delivery fee" value={money(p.delivery_fee_cents)} />}
      {p.rush_fee_cents > 0 && <PriceRow label="Rush fee" value={money(p.rush_fee_cents)} />}
      <PriceRow label={`Tax (${percent(p.tax_rate_bps)})`} value={money(p.tax_cents)} />
      <div className="my-2 border-t border-line" />
      <PriceRow label="Total" value={money(p.total_cents)} strong />
    </div>
  )
}
