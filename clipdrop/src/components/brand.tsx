import { cn } from '@/lib/utils'

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={cn('size-9', className)} aria-hidden>
      <rect width="40" height="40" rx="11" fill="#1c1b1a" />
      <path d="M20 8c4.8 6.2 8.5 10.8 8.5 15.3A8.5 8.5 0 0 1 11.5 23.3C11.5 18.8 15.2 14.2 20 8Z" fill="#b4232f" />
      <rect x="15" y="20.5" width="10" height="3" rx="1" fill="#faf7f2" />
      <path d="M16 25.5h8M17.5 28.2h5" stroke="#faf7f2" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

export function Logo({ className, tagline = false }: { className?: string; tagline?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className="leading-none">
        <span className="block text-lg font-extrabold tracking-tight text-ink">Clip<span className="text-crimson">Drop</span></span>
        {tagline && <span className="mt-1 block text-xs text-ink-3">Supplies delivered fast to your chair.</span>}
      </span>
    </span>
  )
}
