import { Link, Navigate } from 'react-router'
import { ArrowRight, Car, Scissors, Timer, ShieldCheck, Crown } from 'lucide-react'
import { Logo } from '@/components/brand'
import { DemoBanner } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/lib/auth'
import { config, isConfigured } from '@/lib/config'
import { InlineNotice } from '@/components/states'

export default function Welcome() {
  const { session, me, homePath } = useAuth()
  if (session && me) return <Navigate to={homePath} replace />
  return (
    <div className="flex min-h-dvh flex-col">
      <DemoBanner />
      <div className="relative overflow-hidden bg-ink text-white">
        <div className="absolute -right-24 -top-24 size-72 rounded-full bg-crimson/30 blur-3xl" aria-hidden />
        <div className="absolute -bottom-32 -left-16 size-72 rounded-full bg-gold/15 blur-3xl" aria-hidden />
        <div className="relative mx-auto max-w-5xl px-5 pb-14 pt-8 sm:pb-20">
          <div className="[&_span]:!text-white"><Logo /></div>
          <div className="mt-12 grid items-center gap-10 md:grid-cols-[1.1fr_0.9fr]">
            <div>
              <p className="eyebrow !text-gold-soft">On-demand barber supply</p>
              <h1 className="mt-3 text-4xl font-extrabold leading-[1.05] !text-white sm:text-5xl">Supplies delivered fast to your chair.</h1>
              <p className="mt-4 max-w-md text-base text-white/75">Order clippers, blades, disinfectant and more from nearby supply stores. A courier picks it up and brings it straight to your shop — no leaving a client mid-cut.</p>
              <ul className="mt-6 space-y-2 text-sm text-white/85">
                <li className="flex items-center gap-2"><Timer className="size-4 text-gold-soft" />Standard or Rush delivery with live tracking</li>
                <li className="flex items-center gap-2"><Crown className="size-4 text-gold-soft" />Priority Membership: $4.99/mo, free delivery, first in line</li>
                <li className="flex items-center gap-2"><ShieldCheck className="size-4 text-gold-soft" />Card held at checkout, charged after delivery</li>
              </ul>
            </div>
            <img src="/hero.svg" alt="A courier delivering a bag of barber supplies to a barbershop" className="mx-auto w-full max-w-sm drop-shadow-2xl" />
          </div>
        </div>
      </div>
      <div className="mx-auto -mt-8 w-full max-w-5xl flex-1 px-5 pb-10">
        {!isConfigured && <InlineNotice tone="warning" className="mb-4">Backend not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see README).</InlineNotice>}
        <div className="grid gap-4 md:grid-cols-2">
          <RoleCard to="/signup?role=barber" icon={Scissors} title="I'm a barber" body="Order supplies for your shop or chair and track them to the door." cta="Start ordering" />
          <RoleCard to="/signup?role=driver" icon={Car} title="I want to deliver" body="Pick up from supply stores and deliver to barbershops. Keep 100% of tips." cta="Become a courier" />
        </div>
        <p className="mt-6 text-center text-sm text-ink-3">
          Already have an account? <Link to="/login" className="font-semibold text-crimson hover:underline">Log in</Link>
        </p>
        {config.localStack && <p className="mt-2 text-center text-xs text-ink-4">Demo accounts: run <code>npm run local:demo-users</code> for local credentials.</p>}
      </div>
    </div>
  )
}

function RoleCard({ to, icon: Icon, title, body, cta }: { to: string; icon: typeof Car; title: string; body: string; cta: string }) {
  return (
    <Link to={to} className="group flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-raised)]">
      <span className="grid size-12 place-items-center rounded-2xl bg-sunken text-ink"><Icon className="size-6" /></span>
      <h2 className="mt-4 text-lg font-bold">{title}</h2>
      <p className="mt-1 flex-1 text-sm text-ink-3">{body}</p>
      <Button asChild variant="primary" className="mt-4 self-start"><span>{cta}<ArrowRight className="transition-transform group-hover:translate-x-0.5" /></span></Button>
    </Link>
  )
}
