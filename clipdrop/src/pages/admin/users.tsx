import * as React from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, Users } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input, Select } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { MemberBadge } from '@/components/commerce'
import { rpc, errorMessage } from '@/lib/api'
import { date } from '@/lib/format'
import type { Membership, Role } from '@/lib/types'
import { toast } from 'sonner'
import { Table, Td, Th } from './common'

interface AdminUser { id: string; email: string; full_name: string | null; phone: string | null; created_at: string; roles: Role[]; membership: Membership
  driver: null | { is_online: boolean; vehicle_type: string; service_area: string; onboarding_complete: boolean }; order_count: number }

export default function AdminUsers() {
  const [params, setParams] = useSearchParams()
  const role = params.get('role') ?? ''
  const [search, setSearch] = React.useState('')
  const [debounced, setDebounced] = React.useState('')
  React.useEffect(() => { const t = setTimeout(() => setDebounced(search), 300); return () => clearTimeout(t) }, [search])
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'users', debounced, role], queryFn: () => rpc<AdminUser[]>('admin_list_users', { _search: debounced || null, _role: role || null }) })
  const setRole = useMutation({
    mutationFn: (v: { user: string; role: Role; enabled: boolean }) => rpc('admin_set_role', { _user_id: v.user, _role: v.role, _enabled: v.enabled }),
    onSuccess: () => { toast.success('Role updated'); qc.invalidateQueries({ queryKey: ['admin', 'users'] }) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="space-y-4">
      <PageHeader title="Users" subtitle="Barbers, couriers and admins" />
      <InlineNotice tone="neutral">Barber and courier roles can be changed here. Admin access is never granted from the app — it's managed with the server-side admin CLI. Membership status comes only from Stripe.</InlineNotice>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" /><Input aria-label="Search users" className="pl-9" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select aria-label="Role" className="w-44" value={role} onChange={(e) => { const p = new URLSearchParams(params); if (e.target.value) p.set('role', e.target.value); else p.delete('role'); setParams(p, { replace: true }) }}>
          <option value="">All roles</option><option value="barber">Barbers</option><option value="driver">Couriers</option><option value="admin">Admins</option>
        </Select>
      </div>
      {q.isLoading ? <LoadingList rows={5} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState icon={Users} title="No users found" />
        : (
          <Table>
            <thead><tr><Th>User</Th><Th>Joined</Th><Th>Membership</Th><Th>Courier</Th><Th>Orders</Th><Th>Barber</Th><Th>Courier role</Th></tr></thead>
            <tbody>
              {q.data.map((u) => (
                <tr key={u.id}>
                  <Td><p className="font-medium">{u.full_name ?? '—'} {u.roles.includes('admin') && <Badge tone="info" className="ml-1">Admin</Badge>}</p><p className="text-xs text-ink-3">{u.email}</p></Td>
                  <Td className="whitespace-nowrap text-xs">{date(u.created_at)}</Td>
                  <Td>{u.membership.is_active ? <MemberBadge compact /> : <span className="text-xs text-ink-3">{u.membership.status ?? '—'}</span>}</Td>
                  <Td className="text-xs">{u.driver ? <>{u.driver.is_online ? <Badge tone="success">Online</Badge> : <Badge tone="neutral">Offline</Badge>} <span className="text-ink-3">{u.driver.vehicle_type}</span></> : '—'}</Td>
                  <Td className="tabular-nums">{u.order_count}</Td>
                  <Td><Switch aria-label={`Barber role for ${u.email}`} checked={u.roles.includes('barber')} disabled={setRole.isPending} onCheckedChange={(v) => setRole.mutate({ user: u.id, role: 'barber', enabled: v })} /></Td>
                  <Td><Switch aria-label={`Courier role for ${u.email}`} checked={u.roles.includes('driver')} disabled={setRole.isPending} onCheckedChange={(v) => setRole.mutate({ user: u.id, role: 'driver', enabled: v })} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
    </div>
  )
}
