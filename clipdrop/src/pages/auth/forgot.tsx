import * as React from 'react'
import { Link } from 'react-router'
import { MailCheck } from 'lucide-react'
import { AuthLayout } from './auth-layout'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { InlineNotice } from '@/components/states'
import { supabase } from '@/lib/supabase'
import { config } from '@/lib/config'

export default function ForgotPassword() {
  const [email, setEmail] = React.useState('')
  const [sent, setSent] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` })
    setBusy(false)
    if (err) setError(err.message)
    else setSent(true)
  }
  return (
    <AuthLayout title="Reset your password" subtitle="We'll email you a link to choose a new one.">
      {sent ? (
        <div className="space-y-4">
          <InlineNotice tone="success" icon={MailCheck}>If an account exists for {email}, a reset link is on its way.</InlineNotice>
          {config.localStack && <InlineNotice tone="neutral">Local demo: the reset link is printed in the API server console and saved to <code>.local/outbox.log</code>.</InlineNotice>}
          <Button asChild variant="outline" block><Link to="/login">Back to log in</Link></Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email" htmlFor="email"><Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {error && <InlineNotice tone="warning">{error}</InlineNotice>}
          <Button type="submit" size="lg" block loading={busy} disabled={!email}>Send reset link</Button>
          <p className="text-center text-sm"><Link to="/login" className="font-medium text-ink-2 hover:text-ink">Back to log in</Link></p>
        </form>
      )}
    </AuthLayout>
  )
}
