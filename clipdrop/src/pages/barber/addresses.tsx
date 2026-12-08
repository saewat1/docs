import * as React from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState, ErrorState, LoadingList } from '@/components/states'
import { AddressForm } from '@/components/address-form'
import { useAddresses } from '@/lib/hooks'
import { rpc, errorMessage } from '@/lib/api'
import type { Address } from '@/lib/types'
import { toast } from 'sonner'

export default function Addresses() {
  const addresses = useAddresses()
  const qc = useQueryClient()
  const [editing, setEditing] = React.useState<Address | 'new' | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: ['addresses'] })
  const setDefault = useMutation({ mutationFn: (id: string) => rpc('set_default_address', { _address_id: id }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) })
  const del = useMutation({ mutationFn: (id: string) => rpc('delete_address', { _address_id: id }), onSuccess: () => { refresh(); toast.success('Address removed') }, onError: (e) => toast.error(errorMessage(e)) })
  return (
    <div className="page">
      <PageHeader title="Saved addresses" back="/account" action={<Button size="sm" onClick={() => setEditing('new')}><Plus />Add</Button>} />
      {addresses.isLoading ? <LoadingList /> : addresses.error ? <ErrorState error={addresses.error} retry={() => addresses.refetch()} />
        : !addresses.data?.length ? <EmptyState icon={MapPin} title="No saved addresses" body="Add your shop so checkout takes seconds." action={<Button onClick={() => setEditing('new')}><Plus />Add address</Button>} />
        : (
          <ul className="space-y-3">
            {addresses.data.map((a) => (
              <li key={a.id} className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="flex items-center gap-2 font-semibold">{a.label}{a.is_default && <Badge tone="ink">Default</Badge>}</p>
                    <p className="text-ink-2">{a.line1}{a.line2 ? `, ${a.line2}` : ''}</p>
                    <p className="text-ink-3">{a.city}, {a.state} {a.postal_code}</p>
                    {a.instructions && <p className="mt-1 text-xs text-ink-3">“{a.instructions}”</p>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${a.label}`} onClick={() => setEditing(a)}><Pencil /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Delete ${a.label}`} onClick={() => del.mutate(a.id)}><Trash2 /></Button>
                  </div>
                </div>
                {!a.is_default && <Button size="sm" variant="outline" className="mt-3" onClick={() => setDefault.mutate(a.id)}><Star />Make default</Button>}
              </li>
            ))}
          </ul>
        )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={editing === 'new' ? 'Add address' : 'Edit address'}>
          {editing && <AddressForm initial={editing === 'new' ? undefined : editing} onSaved={() => { setEditing(null); toast.success('Address saved') }} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}
