import * as React from 'react'
import { Link } from 'react-router'
import { useMutation } from '@tanstack/react-query'
import { ChevronRight, Crown, LogOut, MapPin, ReceiptText } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/input'
import { MemberBadge } from '@/components/commerce'
import { PushToggle } from '@/components/push-toggle'
import { InlineNotice } from '@/components/states'
import { useAuth } from '@/lib/auth'
import { rpc, errorMessage } from '@/lib/api'
import { toast } from 'sonner'

export default function Account() {
  const { me, refreshMe, signOut } = useAuth()
  const [name, setName] = React.useState(me?.full_name ?? '')
  const [phone, setPhone] = React.useState(me?.phone ?? '')
  const save = useMutation({
    mutationFn: () => rpc('update_profile', { _full_name: name, _phone: phone }),
    onSuccess: () => { refreshMe(); toast.success('Profile saved') },
  })
  return (
    <div className="page space-y-4">
      <PageHeader title="Account" subtitle={me?.email} action={me?.membership.is_active ? <MemberBadge /> : undefined} />
      <Card className="divide-y divide-line">
        {[{ to: '/account/addresses', icon: MapPin, label: 'Saved addresses' }, { to: '/membership', icon: Crown, label: me?.membership.is_active ? 'Priority Membership' : 'Become a Priority Member' },
          { to: '/orders', icon: ReceiptText, label: 'Orders & receipts' }].map((l) => (
          <Link key={l.to} to={l.to} className="flex items-center gap-3 px-4 py-3.5 hover:bg-sunken/50">
            <l.icon className="size-5 text-ink-2" /><span className="flex-1 font-medium">{l.label}</span><ChevronRight className="size-4 text-ink-4" />
          </Link>
        ))}
      </Card>
      <PushToggle purpose="Get told when a courier accepts, is on the way, or messages you — even with ClipDrop closed." />
      <Card className="p-4">
        <h2 className="mb-3 font-semibold">Profile</h2>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <Field label="Name" htmlFor="p-name"><Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
          <Field label="Phone" htmlFor="p-phone" hint="Shared with your courier only during an active delivery."><Input id="p-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" /></Field>
          {save.error && <InlineNotice tone="warning">{errorMessage(save.error)}</InlineNotice>}
          <Button type="submit" loading={save.isPending}>Save</Button>
        </form>
      </Card>
      <Button variant="ghost" onClick={() => signOut()}><LogOut />Sign out</Button>
    </div>
  )
}
