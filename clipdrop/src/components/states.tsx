import * as React from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'

export function LoadingList({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-3', className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4">
          <Skeleton className="size-14 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2 py-1"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /></div>
        </div>
      ))}
    </div>
  )
}

export function LoadingPage() {
  return (
    <div className="page space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-40 w-full rounded-[var(--radius-card)]" />
      <LoadingList rows={2} />
    </div>
  )
}

export function EmptyState({ icon: Icon, title, body, action, className }: {
  icon: React.ComponentType<{ className?: string }>; title: string; body?: React.ReactNode; action?: React.ReactNode; className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-10 text-center', className)}>
      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-sunken text-ink-2"><Icon className="size-6" /></div>
      <h3 className="text-base font-semibold">{title}</h3>
      {body && <p className="mt-1 max-w-sm text-sm text-ink-3">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, retry, className }: { error: unknown; retry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cn('flex items-start gap-3 rounded-[var(--radius-card)] border border-crimson/25 bg-crimson-soft p-4', className)}>
      <AlertTriangle className="mt-0.5 size-5 shrink-0 text-crimson" />
      <div className="flex-1">
        <p className="text-sm font-semibold text-crimson-strong">Something went wrong</p>
        <p className="mt-0.5 text-sm text-ink-2">{errorMessage(error)}</p>
      </div>
      {retry && <Button size="sm" variant="outline" onClick={retry}><RefreshCw />Retry</Button>}
    </div>
  )
}

export function InlineNotice({ tone = 'info', icon: Icon, children, className }: {
  tone?: 'info' | 'warning' | 'success' | 'gold' | 'neutral'; icon?: React.ComponentType<{ className?: string }>; children: React.ReactNode; className?: string
}) {
  const tones = {
    info: 'bg-info-soft text-info border-info/15', warning: 'bg-warning-soft text-warning border-warning/20',
    success: 'bg-success-soft text-success border-success/20', gold: 'bg-gold-soft text-gold-strong border-gold/25',
    neutral: 'bg-sunken text-ink-2 border-line',
  }
  return (
    <div className={cn('flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm', tones[tone], className)}>
      {Icon && <Icon className="mt-0.5 size-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
