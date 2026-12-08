import * as React from 'react'
import { loadStripe } from '@stripe/stripe-js/pure'
import type { Stripe } from '@stripe/stripe-js'
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { CreditCard, FlaskConical, ShieldCheck } from 'lucide-react'
import { Button } from './ui/button'
import { InlineNotice } from './states'
import { callFunction, errorMessage } from '@/lib/api'
import { config } from '@/lib/config'
import { money } from '@/lib/format'
import type { PaymentInit } from '@/lib/types'

let stripePromise: Promise<Stripe | null> | null = null
const getStripe = () => (stripePromise ??= config.stripePublishableKey ? loadStripe(config.stripePublishableKey) : Promise.resolve(null))

const appearance = {
  theme: 'stripe' as const,
  variables: {
    colorPrimary: '#1c1b1a', colorText: '#1c1b1a', colorDanger: '#b4232f', colorBackground: '#ffffff',
    borderRadius: '12px', fontFamily: 'ui-sans-serif, -apple-system, Segoe UI, Roboto, sans-serif', spacingUnit: '4px',
  },
}

export function PaymentForm({ init, kind, onPaid, cta }: {
  init: PaymentInit; kind: 'order' | 'tip'; onPaid: () => void; cta?: string
}) {
  if (init.mode === 'demo') return <DemoPayment init={init} kind={kind} onPaid={onPaid} cta={cta} />
  return (
    <Elements stripe={getStripe()} options={{
      clientSecret: init.client_secret, appearance,
      ...(init.customer_session_client_secret ? { customerSessionClientSecret: init.customer_session_client_secret } : {}),
    }}>
      <StripePayment amount={init.amount_cents} onPaid={onPaid} cta={cta} kind={kind} />
    </Elements>
  )
}

function StripePayment({ amount, onPaid, cta, kind }: { amount: number; onPaid: () => void; cta?: string; kind: 'order' | 'tip' }) {
  const stripe = useStripe()
  const elements = useElements()
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [ready, setReady] = React.useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!stripe || !elements) return
    setBusy(true)
    setError(null)
    const { error: err, paymentIntent } = await stripe.confirmPayment({
      elements, redirect: 'if_required', confirmParams: { return_url: window.location.href },
    })
    setBusy(false)
    if (err) { setError(err.message ?? 'Your payment could not be completed.'); return }
    if (paymentIntent && ['requires_capture', 'succeeded', 'processing'].includes(paymentIntent.status)) onPaid()
    else setError('Payment was not completed. Please try again.')
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <PaymentElement onReady={() => setReady(true)} options={{ layout: 'tabs', wallets: { applePay: 'auto', googlePay: 'auto' } }} />
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <Button type="submit" variant="accent" size="lg" block loading={busy} disabled={!stripe || !ready}>
        {cta ?? `Pay ${money(amount)}`}
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-xs text-ink-3">
        <ShieldCheck className="size-3.5" />
        {kind === 'order' ? 'Your card is authorized now and charged after delivery.' : 'Your tip goes 100% to your courier.'}
      </p>
    </form>
  )
}

function DemoPayment({ init, kind, onPaid, cta }: { init: Extract<PaymentInit, { mode: 'demo' }>; kind: 'order' | 'tip'; onPaid: () => void; cta?: string }) {
  const [busy, setBusy] = React.useState<'pay' | 'decline' | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const run = async (simulate: 'success' | 'decline') => {
    setBusy(simulate === 'success' ? 'pay' : 'decline')
    setError(null)
    try {
      await callFunction(kind === 'order' ? 'demo-confirm-payment' : 'demo-confirm-tip',
                         { payment_intent_id: init.payment_intent_id, simulate })
      if (simulate === 'decline') setError('Your card was declined (simulated). Try again or use another card.')
      else onPaid()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="space-y-4">
      <InlineNotice tone="gold" icon={FlaskConical}>
        <strong className="font-semibold">Demo payment.</strong> Stripe is not configured here, so no card is charged.
        The server processes this exactly like a verified Stripe event.
      </InlineNotice>
      <div className="flex items-center gap-3 rounded-xl border border-line bg-paper p-3">
        <span className="grid size-10 place-items-center rounded-lg bg-ink text-white"><CreditCard className="size-5" /></span>
        <div className="flex-1 text-sm"><p className="font-semibold">Demo Visa •••• 4242</p><p className="text-ink-3">Test card — no real charge</p></div>
      </div>
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <Button variant="accent" size="lg" block loading={busy === 'pay'} disabled={busy !== null} onClick={() => run('success')}>
        {cta ?? `Pay ${money(init.amount_cents)}`}
      </Button>
      {kind === 'order' && (
        <Button variant="ghost" size="sm" block disabled={busy !== null} loading={busy === 'decline'} onClick={() => run('decline')}>
          Simulate a declined card
        </Button>
      )}
    </div>
  )
}
