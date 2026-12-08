import { useQuery } from '@tanstack/react-query'
import { Crown, ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { rpc } from '@/lib/api'
import { date, money } from '@/lib/format'
import { Table, Td, Th } from './common'

interface Sub { user_id: string; email: string; full_name: string | null; status: string; benefits_active: boolean; current_period_end: string | null
  cancel_at_period_end: boolean; unit_amount_cents: number | null; stripe_subscription_id: string; updated_at: string }

export default function AdminSubscriptions() {
  const q = useQuery({ queryKey: ['admin', 'subs'], queryFn: () => rpc<Sub[]>('admin_list_subscriptions') })
  const active = q.data?.filter((s) => s.benefits_active).length ?? 0
  return (
    <div className="space-y-4">
      <PageHeader title="Memberships" subtitle={`ClipDrop Member · $4.99/month · ${active} with active benefits`} />
      <InlineNotice tone="neutral" icon={Crown}>Read-only. Status is synced from Stripe webhooks — change or refund a subscription in the Stripe Dashboard and it updates here automatically. Benefits apply only while status is active/trialing and the period hasn't ended.</InlineNotice>
      {q.isLoading ? <LoadingList rows={4} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState icon={Crown} title="No memberships yet" body="Subscriptions appear here after Stripe confirms checkout." />
        : (
          <Table>
            <thead><tr><Th>Member</Th><Th>Stripe status</Th><Th>Benefits</Th><Th>Renews / ends</Th><Th>Price</Th><Th>Subscription</Th></tr></thead>
            <tbody>
              {q.data.map((s) => (
                <tr key={s.stripe_subscription_id}>
                  <Td><p className="font-medium">{s.full_name ?? '—'}</p><p className="text-xs text-ink-3">{s.email}</p></Td>
                  <Td><Badge tone={s.status === 'active' || s.status === 'trialing' ? 'success' : s.status === 'past_due' ? 'warning' : 'neutral'}>{s.status}</Badge></Td>
                  <Td>{s.benefits_active ? <Badge tone="gold"><Crown />Active</Badge> : <span className="text-xs text-ink-3">None</span>}</Td>
                  <Td className="whitespace-nowrap text-xs">{date(s.current_period_end)}{s.cancel_at_period_end && <span className="block text-warning">Cancels at period end</span>}</Td>
                  <Td className="money text-xs">{money(s.unit_amount_cents)}</Td>
                  <Td className="text-xs">{s.stripe_subscription_id.startsWith('sub_sim') ? <span className="text-ink-3">{s.stripe_subscription_id} (simulated)</span>
                    : <a className="inline-flex items-center gap-1 underline" href={`https://dashboard.stripe.com/test/subscriptions/${s.stripe_subscription_id}`} target="_blank" rel="noreferrer">{s.stripe_subscription_id}<ExternalLink className="size-3" /></a>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
    </div>
  )
}
