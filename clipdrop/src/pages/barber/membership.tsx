import * as React from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Crown, FlaskConical, MessageCircle, Truck, Zap } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { InlineNotice } from '@/components/states'
import { MemberBadge } from '@/components/commerce'
import { useAuth } from '@/lib/auth'
import { callFunction, errorMessage } from '@/lib/api'
import { date, money } from '@/lib/format'
import { toast } from 'sonner'

const BENEFITS = [
  { icon: Zap, title: 'Priority dispatch', body: 'Your orders are offered to couriers before every non-member order.' },
  { icon: Truck, title: 'Delivery fee waived', body: 'No delivery fee on any order. (Rush fee still applies.)' },
  { icon: MessageCircle, title: 'Extended chat', body: 'Message your courier from the moment you order — and after delivery.' },
  { icon: Crown, title: 'Priority Member badge', body: 'Couriers see you’re a member.' },
]

export default function Membership() {
  const { me, refreshMe } = useAuth()
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [demoCheckout, setDemoCheckout] = React.useState(false)
  const [demoManage, setDemoManage] = React.useState(false)
  const m = me?.membership

  React.useEffect(() => {
    // Returning from Stripe Checkout: status arrives via webhook, so poll briefly.
    if (params.get('checkout') === 'success') {
      toast.success('Payment received — activating your membership…')
      let n = 0
      const t = setInterval(() => { n++; refreshMe(); if (n > 10) clearInterval(t) }, 2000)
      setParams({}, { replace: true })
      return () => clearInterval(t)
    }
  }, [params, refreshMe, setParams])

  const done = () => { qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['quote'] }) }
  const join = useMutation({
    mutationFn: () => callFunction<{ mode: 'stripe'; url: string } | { mode: 'demo' }>('create-membership-checkout'),
    onSuccess: (r) => { if (r.mode === 'stripe') window.location.assign(r.url); else setDemoCheckout(true) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const portal = useMutation({
    mutationFn: () => callFunction<{ mode: 'stripe'; url: string } | { mode: 'demo' }>('billing-portal'),
    onSuccess: (r) => { if (r.mode === 'stripe') window.location.assign(r.url); else setDemoManage(true) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const demo = useMutation({
    mutationFn: (action: string) => callFunction(action === 'subscribe' ? 'demo-complete-membership' : 'demo-manage-membership', { action }),
    onSuccess: (_r, action) => {
      setDemoCheckout(false); setDemoManage(false); done()
      toast.success(action === 'subscribe' ? 'Welcome, Priority Member!' : action === 'resume' ? 'Membership will renew.' : action === 'cancel_now' ? 'Membership ended.' : 'Membership will end at the period end.')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  return (
    <div className="page space-y-4">
      <PageHeader title="Priority Membership" back="/account" />
      <Card className="relative overflow-hidden border-gold/30 p-5">
        <div className="absolute -right-10 -top-10 size-40 rounded-full bg-gold-soft" aria-hidden />
        <div className="relative">
          <div className="flex items-center justify-between gap-3">
            <MemberBadge />
            {m?.is_active && <span className="text-sm font-semibold text-success">Active</span>}
          </div>
          <p className="mt-4 text-4xl font-extrabold">{money(m?.price_cents ?? 499)}<span className="text-base font-medium text-ink-3">/month</span></p>
          {m?.is_active ? (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-ink-2">
                {m.cancel_at_period_end ? <>Your membership ends on <strong>{date(m.current_period_end)}</strong>. Benefits stay active until then.</>
                  : <>Renews on <strong>{date(m.current_period_end)}</strong>.</>}
              </p>
              <Button variant="outline" onClick={() => portal.mutate()} loading={portal.isPending}>Manage membership</Button>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              {m?.status === 'past_due' && <InlineNotice tone="warning">Your last payment failed. Update your card to restore benefits.</InlineNotice>}
              <Button variant="member" size="lg" onClick={() => join.mutate()} loading={join.isPending}>Become a Priority Member</Button>
              <p className="text-xs text-ink-3">Billed monthly through Stripe. Cancel anytime — benefits last through the period you paid for.</p>
              {m?.status === 'past_due' && <Button variant="outline" onClick={() => portal.mutate()} loading={portal.isPending}>Update payment method</Button>}
            </div>
          )}
        </div>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        {BENEFITS.map((b) => (
          <Card key={b.title} className="flex gap-3 p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gold-soft text-gold-strong"><b.icon className="size-5" /></span>
            <div><p className="font-semibold">{b.title}</p><p className="text-sm text-ink-3">{b.body}</p></div>
          </Card>
        ))}
      </div>

      <Dialog open={demoCheckout} onOpenChange={setDemoCheckout}>
        <DialogContent title="Demo checkout" description="Stripe isn't configured here, so this simulates Stripe Checkout and its verified webhook.">
          <InlineNotice tone="gold" icon={FlaskConical}>No real charge. In production this opens Stripe Checkout for {money(499)}/month.</InlineNotice>
          <ul className="my-4 space-y-1 text-sm">{BENEFITS.map((b) => <li key={b.title} className="flex gap-2"><Check className="size-4 text-success" />{b.title}</li>)}</ul>
          <Button variant="member" block size="lg" loading={demo.isPending} onClick={() => demo.mutate('subscribe')}>Subscribe for {money(499)}/month (demo)</Button>
        </DialogContent>
      </Dialog>
      <Dialog open={demoManage} onOpenChange={setDemoManage}>
        <DialogContent title="Manage membership (demo)" description="In production this opens the Stripe customer portal.">
          <div className="space-y-2">
            {m?.cancel_at_period_end
              ? <Button block variant="member" loading={demo.isPending} onClick={() => demo.mutate('resume')}>Keep my membership</Button>
              : <Button block variant="outline" loading={demo.isPending} onClick={() => demo.mutate('cancel_at_period_end')}>Cancel at end of period</Button>}
            <Button block variant="danger" loading={demo.isPending} onClick={() => demo.mutate('cancel_now')}>End membership now</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
