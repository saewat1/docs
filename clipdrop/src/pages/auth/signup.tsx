import * as React from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { Car, Scissors } from 'lucide-react'
import { AuthLayout } from './auth-layout'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/tabs'
import { InlineNotice } from '@/components/states'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'

export default function Signup() {
  const [params, setParams] = useSearchParams()
  const role = params.get('role') === 'driver' ? 'driver' : 'barber'
  const { session, me, homePath } = useAuth()
  const [form, setForm] = React.useState({ full_name: '', email: '', password: '' })
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [checkEmail, setCheckEmail] = React.useState(false)

  if (session && me) return <Navigate to={homePath} replace />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (form.password.length < 8) { setError('Use at least 8 characters for your password.'); return }
    setBusy(true)
    setError(null)
    // signup_role is only a request: the database grants barber or driver, never admin.
    const { data, error: err } = await supabase.auth.signUp({
      email: form.email.trim(), password: form.password,
      options: { data: { full_name: form.full_name.trim(), signup_role: role }, emailRedirectTo: `${window.location.origin}/login` },
    })
    setBusy(false)
    if (err) setError(err.message === 'User already registered' ? 'An account with this email already exists. Log in instead.' : err.message)
    else if (!data.session) setCheckEmail(true)
  }

  if (checkEmail) {
    return (
      <AuthLayout title="Check your email" subtitle={`We sent a confirmation link to ${form.email}. Open it to finish creating your account.`}>
        <Button asChild variant="outline" block><Link to="/login">Back to log in</Link></Button>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title={role === 'driver' ? 'Become a ClipDrop courier' : 'Create your barber account'}
      subtitle={role === 'driver' ? 'Deliver supplies to barbershops near you.' : 'Get supplies delivered to your chair in minutes.'}>
      <Segmented label="Account type" value={role} onChange={(v) => setParams({ role: v }, { replace: true })} className="mb-5"
        options={[{ value: 'barber', label: <span className="inline-flex items-center gap-1.5"><Scissors className="size-4" />Barber</span> },
                  { value: 'driver', label: <span className="inline-flex items-center gap-1.5"><Car className="size-4" />Courier</span> }]} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" htmlFor="name">
          <Input id="name" autoComplete="name" required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </Field>
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" inputMode="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Password" htmlFor="password" hint="At least 8 characters.">
          <Input id="password" type="password" autoComplete="new-password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        {error && <InlineNotice tone="warning">{error}</InlineNotice>}
        <Button type="submit" size="lg" block loading={busy} disabled={!form.full_name || !form.email || !form.password}>Create account</Button>
        <p className="text-center text-sm text-ink-3">Already have an account? <Link to="/login" className="font-semibold text-crimson hover:underline">Log in</Link></p>
      </form>
    </AuthLayout>
  )
}
