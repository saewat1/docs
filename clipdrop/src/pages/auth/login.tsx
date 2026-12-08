import * as React from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { AuthLayout } from './auth-layout'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { InlineNotice } from '@/components/states'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'

export default function Login() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { session, me, homePath } = useAuth()
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const next = params.get('next')

  if (session && me) return <Navigate to={next && next.startsWith('/') ? next : homePath} replace />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    if (err) setError(err.message === 'Invalid login credentials' ? 'That email and password don’t match. Try again or reset your password.' : err.message)
    else if (next && next.startsWith('/')) navigate(next, { replace: true })
  }

  return (
    <AuthLayout title="Welcome back" subtitle="Log in to order supplies or start delivering.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <InlineNotice tone="warning">{error}</InlineNotice>}
        <Button type="submit" size="lg" block loading={busy} disabled={!email || !password}>Log in</Button>
        <div className="flex justify-between text-sm">
          <Link to="/forgot-password" className="font-medium text-ink-2 hover:text-ink">Forgot password?</Link>
          <Link to="/welcome" className="font-semibold text-crimson hover:underline">Create account</Link>
        </div>
      </form>
    </AuthLayout>
  )
}
