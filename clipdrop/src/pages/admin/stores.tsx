import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, Pencil, Plus, Store as StoreIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { PinPicker } from '@/components/order-map'
import { todaysHours } from '@/components/store-gate'
import { rpc, errorMessage } from '@/lib/api'
import { dayName } from '@/lib/format'
import type { Store } from '@/lib/types'
import { toast } from 'sonner'

type StoreForm = { id?: string; name: string; address_line: string; city: string; state: string; postal_code: string; lat: number | null; lng: number | null; phone: string; image_url: string; timezone: string; is_active: boolean }
const blank: StoreForm = { name: '', address_line: '', city: 'Atlanta', state: 'GA', postal_code: '', lat: null, lng: null, phone: '', image_url: '', timezone: 'America/New_York', is_active: true }

function StoreDialog({ initial, onClose }: { initial: StoreForm; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = React.useState(initial)
  const set = (k: keyof StoreForm, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  const save = useMutation({
    mutationFn: () => rpc('admin_upsert_store', { _store: f }),
    onSuccess: () => { toast.success('Store saved'); qc.invalidateQueries({ queryKey: ['admin', 'stores'] }); qc.invalidateQueries({ queryKey: ['stores'] }); onClose() },
  })
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={f.id ? 'Edit store' : 'Add store'} className="sm:max-w-2xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <Field label="Name" htmlFor="s-name"><Input id="s-name" required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Street address" htmlFor="s-addr"><Input id="s-addr" required value={f.address_line} onChange={(e) => set('address_line', e.target.value)} /></Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="City" htmlFor="s-city"><Input id="s-city" required value={f.city} onChange={(e) => set('city', e.target.value)} /></Field>
            <Field label="State" htmlFor="s-state"><Input id="s-state" required value={f.state} onChange={(e) => set('state', e.target.value)} /></Field>
            <Field label="ZIP" htmlFor="s-zip"><Input id="s-zip" required value={f.postal_code} onChange={(e) => set('postal_code', e.target.value)} /></Field>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Phone" htmlFor="s-phone"><Input id="s-phone" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
            <Field label="Time zone (IANA)" htmlFor="s-tz"><Input id="s-tz" value={f.timezone} onChange={(e) => set('timezone', e.target.value)} /></Field>
          </div>
          <Field label="Image URL" htmlFor="s-img" hint="Use a self-hosted image (e.g. /stores/storefront-charcoal.svg or the product-images bucket)."><Input id="s-img" value={f.image_url} onChange={(e) => set('image_url', e.target.value)} /></Field>
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink-2">Map location {f.lat != null && <span className="font-normal text-ink-3">({f.lat.toFixed(5)}, {f.lng!.toFixed(5)})</span>}</p>
            <PinPicker className="h-52" value={f.lat != null && f.lng != null ? { lat: f.lat, lng: f.lng } : null} onChange={(p) => setF((x) => ({ ...x, lat: p.lat, lng: p.lng }))} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Input aria-label="Latitude" inputMode="decimal" placeholder="Latitude" value={f.lat ?? ''} onChange={(e) => set('lat', e.target.value === '' ? null : Number(e.target.value))} />
              <Input aria-label="Longitude" inputMode="decimal" placeholder="Longitude" value={f.lng ?? ''} onChange={(e) => set('lng', e.target.value === '' ? null : Number(e.target.value))} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={f.is_active} onCheckedChange={(v) => set('is_active', v)} />Active (visible to barbers)</label>
          {save.error && <InlineNotice tone="warning">{errorMessage(save.error)}</InlineNotice>}
          <Button type="submit" block loading={save.isPending} disabled={f.lat == null || f.lng == null}>Save store</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type DayRow = { open: boolean; open_time: string; close_time: string }
function HoursDialog({ store, onClose }: { store: Store; onClose: () => void }) {
  const qc = useQueryClient()
  const [rows, setRows] = React.useState<DayRow[]>(() => Array.from({ length: 7 }, (_, d) => {
    const h = store.hours.find((x) => x.day_of_week === d)
    return { open: Boolean(h), open_time: h?.open_time.slice(0, 5) ?? '09:00', close_time: h?.close_time.slice(0, 5) ?? '19:00' }
  }))
  const save = useMutation({
    mutationFn: () => rpc('admin_set_store_hours', { _store_id: store.id, _hours: rows.flatMap((r, d) => (r.open ? [{ day_of_week: d, open_time: r.open_time, close_time: r.close_time }] : [])) }),
    onSuccess: () => { toast.success('Hours saved'); qc.invalidateQueries({ queryKey: ['admin', 'stores'] }); qc.invalidateQueries({ queryKey: ['stores'] }); onClose() },
  })
  const upd = (d: number, patch: Partial<DayRow>) => setRows((rs) => rs.map((r, i) => (i === d ? { ...r, ...patch } : r)))
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={`Hours · ${store.name}`} description={`Local time (${store.timezone}). Closing must be after opening; use 00:00–23:59 for all day.`}>
        <div className="space-y-2">
          {rows.map((r, d) => (
            <div key={d} className="flex items-center gap-2">
              <span className="w-12 text-sm font-medium">{dayName(d).slice(0, 3)}</span>
              <Switch checked={r.open} onCheckedChange={(v) => upd(d, { open: v })} aria-label={`Open on ${dayName(d)}`} />
              {r.open ? (<>
                <Input type="time" aria-label={`${dayName(d)} opens`} className="h-10 flex-1 px-2" value={r.open_time} onChange={(e) => upd(d, { open_time: e.target.value })} />
                <span className="text-ink-3">–</span>
                <Input type="time" aria-label={`${dayName(d)} closes`} className="h-10 flex-1 px-2" value={r.close_time} onChange={(e) => upd(d, { close_time: e.target.value })} />
              </>) : <span className="flex-1 text-sm text-ink-3">Closed</span>}
            </div>
          ))}
        </div>
        {save.error && <InlineNotice tone="warning" className="mt-3">{errorMessage(save.error)}</InlineNotice>}
        <Button block className="mt-4" loading={save.isPending} onClick={() => save.mutate()}>Save hours</Button>
      </DialogContent>
    </Dialog>
  )
}

export default function AdminStores() {
  const q = useQuery({ queryKey: ['admin', 'stores'], queryFn: () => rpc<Store[]>('admin_list_stores') })
  const [editing, setEditing] = React.useState<StoreForm | null>(null)
  const [hours, setHours] = React.useState<Store | null>(null)
  return (
    <div className="space-y-4">
      <PageHeader title="Stores" subtitle="Partner supply stores, locations and opening hours" action={<Button onClick={() => setEditing(blank)}><Plus />Add store</Button>} />
      {q.isLoading ? <LoadingList rows={3} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : !q.data?.length ? <EmptyState icon={StoreIcon} title="No stores yet" body="Add the first partner store to start taking orders." />
        : (
          <div className="grid gap-3 md:grid-cols-2">
            {q.data.map((s) => (
              <Card key={s.id} className="flex gap-3 p-4">
                <img src={s.image_url ?? '/stores/storefront-charcoal.svg'} alt="" className="size-16 shrink-0 rounded-xl bg-sunken object-cover" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{s.name}</p>
                    {!s.is_active ? <Badge tone="neutral">Inactive</Badge> : s.is_open ? <Badge tone="success">Open now</Badge> : <Badge tone="warning">Closed now</Badge>}</div>
                  <p className="truncate text-sm text-ink-3">{s.address_line}, {s.city}</p>
                  <p className="text-xs text-ink-3">{todaysHours(s)} · {s.product_count} products</p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing({ id: s.id, name: s.name, address_line: s.address_line, city: s.city, state: s.state, postal_code: s.postal_code, lat: s.lat, lng: s.lng, phone: s.phone ?? '', image_url: s.image_url ?? '', timezone: s.timezone, is_active: s.is_active })}><Pencil />Edit</Button>
                    <Button size="sm" variant="outline" onClick={() => setHours(s)}><Clock />Hours</Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      {editing && <StoreDialog initial={editing} onClose={() => setEditing(null)} />}
      {hours && <HoursDialog store={hours} onClose={() => setHours(null)} />}
    </div>
  )
}
