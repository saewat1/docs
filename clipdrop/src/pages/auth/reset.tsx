import * as React from 'react'
import { useNavigate } from 'react-router'
import { AuthLayout } from './auth-layout'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { InlineNotice } from '@/components/states'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { toast } from 'sonner'

export default function ResetPassword() {
  const { session, ready, homePath } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password.length < 8) { setError('Use at least 8 characters.'); return }
    setBusy(true)
    const { error: err } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (err) setError(err.message)
    else { toast.success('Password updated'); navigate(homePath, { replace: true }) }
  }
  return (
    <AuthLayout title="Choose a new password">
      {ready && !session ? (
        <InlineNotice tone="warning">This reset link is invalid or has expired. Request a new one from the log in page.</InlineNotice>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="New password" htmlFor="pw" hint="At least 8 characters.">
            <Input id="pw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {error && <InlineNotice tone="warning">{error}</InlineNotice>}
          <Button type="submit" size="lg" block loading={busy} disabled={!password}>Update password</Button>
        </form>
      )}
    </AuthLayout>
  )
}
