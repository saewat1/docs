import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FlaskConical, ScrollText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/input'
import { PageHeader } from '@/components/shell'
import { ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { rpc, errorMessage } from '@/lib/api'
import { dateTime, money } from '@/lib/format'
import { toast } from 'sonner'

type Settings = Record<string, number | boolean | string | null>
type Kind = 'money' | 'bps' | 'int' | 'num'
const GROUPS: { title: string; note?: string; fields: { key: string; label: string; kind: Kind; hint?: string }[] }[] = [
  { title: 'Customer fees', note: 'Members get the delivery fee waived; the rush fee always applies.', fields: [
    { key: 'delivery_fee_cents', label: 'Delivery fee', kind: 'money' },
    { key: 'rush_fee_cents', label: 'Rush fee', kind: 'money' },
    { key: 'tax_rate_bps', label: 'Sales tax rate', kind: 'bps', hint: 'Percent, applied to the item subtotal.' },
  ] },
  { title: 'Courier pay', note: 'Earnings per delivery = base + rush bonus (rush orders) + 100% of tips.', fields: [
    { key: 'driver_base_pay_cents', label: 'Base pay per delivery', kind: 'money' },
    { key: 'driver_rush_bonus_cents', label: 'Rush bonus', kind: 'money' },
  ] },
  { title: 'Dispatch', note: 'Offers go to the nearest eligible couriers in batches; the radius expands each round.', fields: [
    { key: 'dispatch_initial_radius_km', label: 'Initial radius (km)', kind: 'num' },
    { key: 'dispatch_radius_step_km', label: 'Radius step per round (km)', kind: 'num' },
    { key: 'dispatch_max_radius_km', label: 'Max radius (km)', kind: 'num' },
    { key: 'dispatch_batch_size', label: 'Couriers per batch', kind: 'int', hint: '1–10' },
    { key: 'offer_timeout_seconds', label: 'Offer timeout (s)', kind: 'int', hint: '20–300' },
    { key: 'dispatch_retry_seconds', label: 'Retry interval (s)', kind: 'int', hint: '5–600' },
    { key: 'dispatch_give_up_minutes', label: 'Give up after (min)', kind: 'int', hint: 'Order is cancelled and the hold released.' },
    { key: 'unpaid_order_timeout_minutes', label: 'Unpaid order timeout (min)', kind: 'int' },
    { key: 'location_stale_seconds', label: 'Location fresh for (s)', kind: 'int' },
  ] },
  { title: 'ETA estimate', note: 'ETAs are a straight-line heuristic and are always labelled as estimates.', fields: [
    { key: 'eta_speed_kmh', label: 'Average speed (km/h)', kind: 'num' },
    { key: 'eta_pickup_minutes', label: 'Pickup time (min)', kind: 'int' },
  ] },
]

const toInput = (v: unknown, k: Kind) => (v == null ? '' : k === 'money' ? (Number(v) / 100).toFixed(2) : k === 'bps' ? String(Number(v) / 100) : String(v))
const fromInput = (s: string, k: Kind) => (k === 'money' ? Math.round(Number(s) * 100) : k === 'bps' ? Math.round(Number(s) * 100) : Number(s))

interface AuditRow { id: number; action: string; entity: string; entity_id: string | null; actor_email: string | null; created_at: string; details: unknown }

export default function AdminSettings() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => rpc<Settings>('admin_get_settings') })
  const audit = useQuery({ queryKey: ['admin', 'audit'], queryFn: () => rpc<AuditRow[]>('admin_audit_log', { _limit: 50 }) })
  const [form, setForm] = React.useState<Record<string, string>>({})
  React.useEffect(() => {
    if (!q.data) return
    const f: Record<string, string> = {}
    for (const g of GROUPS) for (const fl of g.fields) f[fl.key] = toInput(q.data[fl.key], fl.kind)
    setForm(f)
  }, [q.data])
  const patch = React.useMemo(() => {
    if (!q.data) return {}
    const p: Record<string, number> = {}
    for (const g of GROUPS) for (const fl of g.fields) {
      const v = form[fl.key]
      if (v === undefined || v === '' || Number.isNaN(Number(v))) continue
      const n = fromInput(v, fl.kind)
      if (n !== Number(q.data[fl.key])) p[fl.key] = n
    }
    return p
  }, [form, q.data])
  const save = useMutation({
    mutationFn: () => rpc<Settings>('admin_update_settings', { _patch: patch }),
    onSuccess: (s) => { qc.setQueryData(['admin', 'settings'], s); qc.invalidateQueries({ queryKey: ['settings-public'] }); qc.invalidateQueries({ queryKey: ['admin', 'audit'] }); toast.success('Settings saved') },
  })
  const changed = Object.keys(patch).length
  if (q.isLoading) return <LoadingList rows={5} />
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />
  return (
    <div className="space-y-5 pb-24">
      <PageHeader title="Fees & settings" subtitle={`Membership is fixed at ${money(499)}/month (set in Stripe; not editable here).`} />
      {q.data?.values_are_demo_defaults === true && <InlineNotice tone="warning" icon={FlaskConical}>These are <strong>demo default values</strong>, not business decisions. Set your real fees and courier pay before launch — saving any change clears this flag.</InlineNotice>}
      <form onSubmit={(e) => { e.preventDefault(); save.mutate() }} className="space-y-4">
        {GROUPS.map((g) => (
          <Card key={g.title} className="p-4 sm:p-5">
            <h2 className="font-semibold">{g.title}</h2>
            {g.note && <p className="mb-3 text-sm text-ink-3">{g.note}</p>}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {g.fields.map((fl) => (
                <Field key={fl.key} label={fl.label + (fl.kind === 'money' ? ' ($)' : fl.kind === 'bps' ? ' (%)' : '')} htmlFor={fl.key} hint={fl.hint}>
                  <Input id={fl.key} inputMode="decimal" value={form[fl.key] ?? ''} onChange={(e) => setForm((f) => ({ ...f, [fl.key]: e.target.value }))} />
                </Field>
              ))}
            </div>
          </Card>
        ))}
        {save.error && <InlineNotice tone="warning">{errorMessage(save.error)}</InlineNotice>}
        <div className={`flex justify-end ${changed ? 'sticky bottom-3' : ''}`}>
          <Button type="submit" size="lg" disabled={!changed} loading={save.isPending} className={changed ? 'shadow-raised' : ''}>{changed ? `Save ${changed} change${changed === 1 ? '' : 's'}` : 'No changes'}</Button>
        </div>
      </form>
      <Card className="p-4 sm:p-5">
        <h2 className="mb-2 flex items-center gap-2 font-semibold"><ScrollText className="size-4" />Audit log</h2>
        {audit.isLoading ? <LoadingList rows={2} /> : !audit.data?.length ? <p className="text-sm text-ink-3">No admin actions yet.</p> : (
          <ul className="divide-y divide-line text-sm">
            {audit.data.map((a) => (
              <li key={a.id} className="py-2">
                <p><span className="font-medium">{a.action.replace(/_/g, ' ')}</span> <span className="text-ink-3">· {a.entity}{a.entity_id ? ` ${a.entity_id.slice(0, 8)}` : ''}</span></p>
                <p className="text-xs text-ink-3">{a.actor_email ?? 'system'} · {dateTime(a.created_at)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
