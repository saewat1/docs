import { useQuery } from '@tanstack/react-query'
import { History, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/shell'
import { StatusPill } from '@/components/commerce'
import { LoadingList } from '@/components/states'
import { PushToggle } from '@/components/push-toggle'
import { useAuth } from '@/lib/auth'
import { rpc } from '@/lib/api'
import { date, money } from '@/lib/format'
import type { OrderStatus } from '@/lib/types'
import { toast } from 'sonner'
import { DriverProfileForm } from './onboarding'

type HistoryRow = { id: string; order_number: number; status: OrderStatus; status_label: string; store_name: string; delivered_at: string | null; created_at: string; earned_cents: number }

export default function DriverProfilePage() {
  const { me, signOut } = useAuth()
  const history = useQuery({ queryKey: ['driver', 'history'], queryFn: () => rpc<HistoryRow[]>('driver_history', { _limit: 20 }) })
  return (
    <div className="page space-y-5">
      <PageHeader title="Profile" subtitle={me?.email} />
      <PushToggle purpose="Hear about new delivery offers, tips and messages while ClipDrop is in the background." />
      <Card className="p-4 sm:p-5">
        <DriverProfileForm initial={me?.driver} submitLabel="Save changes" onSaved={() => toast.success('Profile saved')} />
      </Card>
      <section>
        <h2 className="mb-2 flex items-center gap-2 text-lg font-bold"><History className="size-5" />Delivery history</h2>
        {history.isLoading ? <LoadingList rows={2} /> : !history.data?.length ? <p className="text-sm text-ink-3">No deliveries yet.</p> : (
          <Card className="divide-y divide-line">
            {history.data.map((h) => (
              <div key={h.id} className="flex items-center gap-3 p-3.5">
                <div className="min-w-0 flex-1"><p className="font-medium">#{h.order_number} · {h.store_name}</p><p className="text-xs text-ink-3">{date(h.delivered_at ?? h.created_at)}</p></div>
                <div className="flex flex-col items-end gap-1"><StatusPill status={h.status} label={h.status_label} />{h.earned_cents > 0 && <span className="money text-sm font-semibold">{money(h.earned_cents)}</span>}</div>
              </div>
            ))}
          </Card>
        )}
      </section>
      <Button variant="outline" block onClick={() => signOut()}><LogOut />Sign out</Button>
    </div>
  )
}
