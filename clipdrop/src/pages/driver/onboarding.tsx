import * as React from 'react'
import { useNavigate } from 'react-router'
import { useMutation } from '@tanstack/react-query'
import { Bike, Car, Footprints, LocateFixed } from 'lucide-react'
import { Logo } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/input'
import { InlineNotice } from '@/components/states'
import { useAuth } from '@/lib/auth'
import { rpc, errorMessage } from '@/lib/api'
import { getPosition, geoErrorMessage } from '@/lib/geo'
import type { DriverProfile } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

const VEHICLES = [
  { value: 'car', label: 'Car', icon: Car }, { value: 'motorcycle', label: 'Motorcycle', icon: Bike }, { value: 'scooter', label: 'Scooter', icon: Bike },
  { value: 'ebike', label: 'E-bike', icon: Bike }, { value: 'bicycle', label: 'Bicycle', icon: Bike }, { value: 'on_foot', label: 'On foot', icon: Footprints },
]

export function DriverProfileForm({ initial, onSaved, submitLabel }: { initial?: DriverProfile | null; onSaved: () => void; submitLabel: string }) {
  const { me, refreshMe } = useAuth()
  const [f, setF] = React.useState({
    full_name: initial?.full_name ?? me?.full_name ?? '', phone: initial?.phone ?? me?.phone ?? '',
    vehicle_type: initial?.vehicle_type ?? 'car', vehicle_description: initial?.vehicle_description ?? '',
    payout_method: initial?.payout_method ?? 'manual', payout_email: initial?.payout_email ?? me?.email ?? '',
    service_area: initial?.service_area ?? '', service_lat: initial?.service_lat ?? null as number | null, service_lng: initial?.service_lng ?? null as number | null,
  })
  const [geoNote, setGeoNote] = React.useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => rpc('driver_onboard', { _profile: f }),
    onSuccess: async () => { await refreshMe(); onSaved() },
  })
  const set = (k: keyof typeof f, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name" htmlFor="d-name"><Input id="d-name" autoComplete="name" value={f.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
        <Field label="Mobile phone" htmlFor="d-phone" hint="Customers can call you during an active delivery."><Input id="d-phone" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-ink-2">Vehicle</legend>
        <div className="grid grid-cols-3 gap-2">
          {VEHICLES.map((v) => (
            <button type="button" key={v.value} onClick={() => set('vehicle_type', v.value)} aria-pressed={f.vehicle_type === v.value}
              className={cn('flex h-16 flex-col items-center justify-center gap-1 rounded-xl border text-sm font-medium', f.vehicle_type === v.value ? 'border-ink bg-ink text-white' : 'border-line bg-surface hover:border-line-strong')}>
              <v.icon className="size-5" />{v.label}
            </button>
          ))}
        </div>
      </fieldset>
      <Field label="Vehicle description" htmlFor="d-veh" hint="Helps barbers spot you, e.g. “Gray Honda Civic”."><Input id="d-veh" value={f.vehicle_description} onChange={(e) => set('vehicle_description', e.target.value)} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Payout method" htmlFor="d-pm" hint="Stripe Connect payouts are not enabled yet; ClipDrop pays from the payout ledger.">
          <Select id="d-pm" value={f.payout_method} onChange={(e) => set('payout_method', e.target.value)}>
            <option value="manual">Direct deposit (ledger)</option>
            <option value="stripe_connect" disabled>Stripe Connect (coming soon)</option>
          </Select>
        </Field>
        <Field label="Payout email" htmlFor="d-pe"><Input id="d-pe" type="email" value={f.payout_email} onChange={(e) => set('payout_email', e.target.value)} /></Field>
      </div>
      <Field label="Service area" htmlFor="d-area" hint="Neighborhoods or city you want to deliver in.">
        <div className="flex gap-2">
          <Input id="d-area" placeholder="e.g. Midtown & West End, Atlanta" value={f.service_area} onChange={(e) => set('service_area', e.target.value)} />
          <Button type="button" variant="outline" size="icon" aria-label="Use my location as area center" onClick={async () => {
            const p = await getPosition()
            if (p.ok) { setF((x) => ({ ...x, service_lat: p.lat, service_lng: p.lng })); setGeoNote('Area center set from your location.') }
            else setGeoNote(geoErrorMessage(p.reason))
          }}><LocateFixed /></Button>
        </div>
      </Field>
      {geoNote && <p className="text-xs text-ink-3">{geoNote}</p>}
      {save.error && <InlineNotice tone="warning">{errorMessage(save.error)}</InlineNotice>}
      <Button type="submit" size="lg" block loading={save.isPending}>{submitLabel}</Button>
    </form>
  )
}

export default function DriverOnboarding() {
  const navigate = useNavigate()
  const { me } = useAuth()
  return (
    <div className="page max-w-xl">
      <div className="mb-6"><Logo /></div>
      <h1 className="text-2xl font-bold">Set up your courier profile</h1>
      <p className="mt-1 text-ink-3">A few details and you can go online. You keep 100% of tips.</p>
      <Card className="mt-5 p-4 sm:p-5">
        <DriverProfileForm initial={me?.driver} submitLabel="Finish & start driving" onSaved={() => { toast.success("You're all set!"); navigate('/driver', { replace: true }) }} />
      </Card>
    </div>
  )
}
