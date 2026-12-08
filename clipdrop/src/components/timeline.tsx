import { Check } from 'lucide-react'
import { DELIVERY_STEPS, stepIndex } from '@/lib/status'
import { time } from '@/lib/format'
import type { OrderDetail } from '@/lib/types'
import { cn } from '@/lib/utils'

const TS: Record<string, keyof OrderDetail> = {
  searching: 'paid_at', accepted: 'accepted_at', at_store: 'at_store_at', picked_up: 'picked_up_at', en_route: 'en_route_at', delivered: 'delivered_at',
}

export function StatusTimeline({ order, compact }: { order: OrderDetail; compact?: boolean }) {
  const current = stepIndex(order.status)
  return (
    <ol className={cn('relative', compact ? 'space-y-2' : 'space-y-3')} aria-label="Delivery progress">
      {DELIVERY_STEPS.map((s, i) => {
        const idx = stepIndex(s.status)
        const done = order.status !== 'cancelled' && current > idx
        const active = order.status !== 'cancelled' && current === idx
        const ts = order[TS[s.status]] as string | null
        return (
          <li key={s.status} className="relative flex items-start gap-3" aria-current={active ? 'step' : undefined}>
            {i < DELIVERY_STEPS.length - 1 && (
              <span className={cn('absolute left-[13px] top-7 h-[calc(100%-0.25rem)] w-0.5', done ? 'bg-ink' : 'bg-line')} aria-hidden />
            )}
            <span className={cn('relative z-10 grid size-7 shrink-0 place-items-center rounded-full border-2 text-xs font-bold',
              done ? 'border-ink bg-ink text-white' : active ? 'border-crimson bg-surface text-crimson' : 'border-line bg-surface text-ink-4')}>
              {done ? <Check className="size-4" strokeWidth={3} /> : active ? <span className="size-2 rounded-full bg-crimson" /> : null}
            </span>
            <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2 pt-0.5">
              <span className={cn('text-sm', active ? 'font-semibold text-ink' : done ? 'text-ink-2' : 'text-ink-4')}>{s.label}</span>
              <span className="text-xs tabular-nums text-ink-3">{ts ? time(ts) : ''}</span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
