import * as React from 'react'
import { NavLink, Outlet, Link, Navigate, useLocation } from 'react-router'
import { Home, Store, ShoppingBag, ReceiptText, User, Gauge, Wallet, Landmark, FlaskConical, LayoutDashboard,
         ClipboardList, Boxes, Users, Settings, Crown, Banknote, LogOut, Package } from 'lucide-react'
import { Logo, LogoMark } from './brand'
import { NotificationBell } from './notifications'
import { MemberBadge } from './commerce'
import { LoadingPage, ErrorState } from './states'
import { useAuth } from '@/lib/auth'
import { useCart } from '@/lib/cart'
import { config } from '@/lib/config'
import type { Role } from '@/lib/types'
import { cn } from '@/lib/utils'

export function DemoBanner() {
  if (!config.localStack && config.stripePublishableKey) return null
  return (
    <div className="no-print flex items-center justify-center gap-2 bg-ink px-3 py-1.5 text-center text-xs font-medium text-white/90">
      <FlaskConical className="size-3.5 text-gold-soft" />
      <span>{config.localStack ? 'Demo mode — local data, simulated payments. No real charges.' : 'Card payments are not configured — payments run in demo mode.'}</span>
    </div>
  )
}

/** Route guard: signed in + role. Never trusts anything but server-provided roles. */
export function RequireRole({ role, children }: { role: Role; children: React.ReactNode }) {
  const { session, ready, me, meLoading, meError, refreshMe, homePath } = useAuth()
  const location = useLocation()
  if (!ready || (session && meLoading)) return <LoadingPage />
  if (!session) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (meError) return <div className="page"><ErrorState error={meError} retry={() => refreshMe()} /></div>
  if (!me?.roles.includes(role)) return <Navigate to={homePath} replace />
  return <>{children}</>
}

type NavItem = { to: string; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number; end?: boolean }

function BottomNav({ items }: { items: NavItem[] }) {
  return (
    <nav aria-label="Primary" className="no-print safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur md:hidden">
      <ul className="mx-auto flex max-w-lg">
        {items.map((it) => (
          <li key={it.to} className="flex-1">
            <NavLink to={it.to} end={it.end} className={({ isActive }) => cn(
              'relative flex h-[var(--spacing-nav)] flex-col items-center justify-center gap-1 text-2xs font-semibold',
              isActive ? 'text-ink' : 'text-ink-3')}>
              {({ isActive }) => (<>
                <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-colors', isActive && 'bg-sunken')}>
                  <it.icon className="size-5" />
                </span>
                {it.label}
                {!!it.badge && <span className="absolute left-1/2 top-1.5 ml-2 grid min-w-5 place-items-center rounded-full bg-crimson px-1 text-2xs font-bold text-white">{it.badge}</span>}
              </>)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function TopNav({ items }: { items: NavItem[] }) {
  return (
    <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
      {items.map((it) => (
        <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => cn(
          'relative inline-flex h-10 items-center gap-2 rounded-full px-3.5 text-sm font-semibold',
          isActive ? 'bg-sunken text-ink' : 'text-ink-3 hover:text-ink')}>
          <it.icon className="size-4" />{it.label}
          {!!it.badge && <span className="grid min-w-5 place-items-center rounded-full bg-crimson px-1 text-2xs font-bold text-white">{it.badge}</span>}
        </NavLink>
      ))}
    </nav>
  )
}

function Header({ items, home, extra }: { items: NavItem[]; home: string; extra?: React.ReactNode }) {
  return (
    <header className="no-print sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link to={home} aria-label="ClipDrop home"><Logo /></Link>
        <TopNav items={items} />
        <div className="flex items-center gap-1">{extra}<NotificationBell /></div>
      </div>
    </header>
  )
}

export function BarberShell() {
  const { count } = useCart()
  const { me } = useAuth()
  const items: NavItem[] = [
    { to: '/home', label: 'Home', icon: Home },
    { to: '/shop', label: 'Shop', icon: Store },
    { to: '/cart', label: 'Cart', icon: ShoppingBag, badge: count },
    { to: '/orders', label: 'Orders', icon: ReceiptText },
    { to: '/account', label: 'Account', icon: User },
  ]
  return (
    <RequireRole role="barber">
      <div className="min-h-dvh pb-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] md:pb-0">
        <DemoBanner />
        <Header items={items} home="/home" extra={me?.membership.is_active ? <Link to="/membership" className="hidden sm:block"><MemberBadge compact /></Link> : null} />
        <main><Outlet /></main>
        <BottomNav items={items} />
      </div>
    </RequireRole>
  )
}

export function DriverShell() {
  const items: NavItem[] = [
    { to: '/driver', label: 'Drive', icon: Gauge, end: true },
    { to: '/driver/active', label: 'Delivery', icon: Package },
    { to: '/driver/earnings', label: 'Earnings', icon: Wallet },
    { to: '/driver/payouts', label: 'Payouts', icon: Landmark },
    { to: '/driver/profile', label: 'Profile', icon: User },
  ]
  return (
    <RequireRole role="driver">
      <div className="min-h-dvh pb-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] md:pb-0">
        <DemoBanner />
        <Header items={items} home="/driver" />
        <main><Outlet /></main>
        <BottomNav items={items} />
      </div>
    </RequireRole>
  )
}

const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/orders', label: 'Orders', icon: ClipboardList },
  { to: '/admin/stores', label: 'Stores', icon: Store },
  { to: '/admin/catalog', label: 'Catalog', icon: Boxes },
  { to: '/admin/users', label: 'Users', icon: Users },
  { to: '/admin/subscriptions', label: 'Memberships', icon: Crown },
  { to: '/admin/payouts', label: 'Payouts', icon: Banknote },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
]

export function AdminShell() {
  const { me, signOut } = useAuth()
  return (
    <RequireRole role="admin">
      <DemoBanner />
      <div className="flex min-h-dvh">
        <aside className="no-print sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface p-4 lg:flex">
          <Link to="/admin" className="mb-6 px-2"><Logo /></Link>
          <p className="eyebrow mb-2 px-3">Admin</p>
          <nav aria-label="Admin" className="flex flex-1 flex-col gap-0.5">
            {ADMIN_NAV.map((it) => (
              <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => cn(
                'flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium', isActive ? 'bg-ink text-white' : 'text-ink-2 hover:bg-sunken')}>
                <it.icon className="size-4" />{it.label}
              </NavLink>
            ))}
          </nav>
          <div className="border-t border-line pt-3">
            <p className="truncate px-3 text-xs text-ink-3">{me?.email}</p>
            <button onClick={() => signOut()} className="mt-1 flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-ink-2 hover:bg-sunken"><LogOut className="size-4" />Sign out</button>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="no-print sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur lg:hidden">
            <div className="flex h-14 items-center justify-between px-4">
              <Link to="/admin" className="flex items-center gap-2"><LogoMark className="size-8" /><span className="font-bold">Admin</span></Link>
              <div className="flex items-center"><NotificationBell /><button onClick={() => signOut()} aria-label="Sign out" className="grid size-11 place-items-center rounded-full hover:bg-sunken"><LogOut className="size-5" /></button></div>
            </div>
            <nav aria-label="Admin" className="scrollbar-none flex gap-1 overflow-x-auto px-3 pb-2">
              {ADMIN_NAV.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => cn(
                  'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium', isActive ? 'bg-ink text-white' : 'bg-surface text-ink-2 border border-line')}>
                  <it.icon className="size-4" />{it.label}
                </NavLink>
              ))}
            </nav>
          </header>
          <main className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 lg:px-8"><Outlet /></main>
        </div>
      </div>
    </RequireRole>
  )
}

export function PageHeader({ title, subtitle, back, action }: { title: React.ReactNode; subtitle?: React.ReactNode; back?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div className="min-w-0">
        {back && <Link to={back} className="mb-1 inline-flex text-sm font-medium text-ink-3 hover:text-ink">← Back</Link>}
        <h1 className="text-2xl font-bold sm:text-[1.75rem]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-3">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}
