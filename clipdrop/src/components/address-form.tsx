import * as React from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LocateFixed, Search } from 'lucide-react'
import { Button } from './ui/button'
import { Field, Input, Textarea } from './ui/input'
import { InlineNotice } from './states'
import { PinPicker } from './order-map'
import { callFunction, errorMessage, rpc } from '@/lib/api'
import { getPosition, geoErrorMessage } from '@/lib/geo'
import type { Address } from '@/lib/types'

type Draft = Omit<Address, 'id' | 'is_default' | 'lat' | 'lng'> & { id?: string; lat: number | null; lng: number | null; is_default: boolean }
const blank: Draft = { label: 'Shop', line1: '', line2: '', city: '', state: '', postal_code: '', instructions: '', lat: null, lng: null, is_default: false }

export function AddressForm({ initial, onSaved }: { initial?: Address; onSaved: (a: Address) => void }) {
  const qc = useQueryClient()
  const [d, setD] = React.useState<Draft>(initial ? { ...initial, line2: initial.line2 ?? '', instructions: initial.instructions ?? '' } : blank)
  const [query, setQuery] = React.useState('')
  const [results, setResults] = React.useState<{ label: string; line1: string; city: string; state: string; postal_code: string; lat: number; lng: number }[]>([])
  const [notice, setNotice] = React.useState<string | null>(null)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))

  const save = useMutation({
    mutationFn: () => rpc<Address>('upsert_address', { _address: d }),
    onSuccess: (a) => { qc.invalidateQueries({ queryKey: ['addresses'] }); onSaved(a) },
  })
  const search = useMutation({
    mutationFn: () => callFunction<{ results: typeof results }>('geocode', { query }),
    onSuccess: (r) => { setResults(r.results); if (!r.results.length) setNotice('No matches. Drop a pin on the map instead.') },
    onError: (e) => setNotice(errorMessage(e)),
  })
  const locate = async () => {
    setNotice(null)
    const p = await getPosition()
    if (p.ok) setD((x) => ({ ...x, lat: p.lat, lng: p.lng }))
    else setNotice(geoErrorMessage(p.reason))
  }

  const valid = d.line1.trim().length >= 3 && d.city.trim() && d.state.trim() && d.postal_code.trim().length >= 3 && d.lat != null
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate() }}>
      <div className="flex gap-2">
        <label htmlFor="addr-search" className="sr-only">Search address</label>
        <Input id="addr-search" placeholder="Search an address" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button type="button" variant="outline" onClick={() => search.mutate()} loading={search.isPending} disabled={query.trim().length < 4} aria-label="Search"><Search /></Button>
      </div>
      {results.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {results.map((r) => (
            <li key={`${r.lat},${r.lng}`}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-sunken"
              onClick={() => { setD((x) => ({ ...x, ...r, label: x.label })); setResults([]) }}>{r.label}</button></li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Label" htmlFor="a-label"><Input id="a-label" value={d.label} onChange={(e) => set('label', e.target.value)} placeholder="Shop" /></Field>
        <Field label="Suite / chair" htmlFor="a-line2"><Input id="a-line2" value={d.line2 ?? ''} onChange={(e) => set('line2', e.target.value)} placeholder="Suite 2" /></Field>
      </div>
      <Field label="Street address" htmlFor="a-line1"><Input id="a-line1" autoComplete="address-line1" value={d.line1} onChange={(e) => set('line1', e.target.value)} /></Field>
      <div className="grid grid-cols-[1fr_5rem_6.5rem] gap-2">
        <Field label="City" htmlFor="a-city"><Input id="a-city" autoComplete="address-level2" value={d.city} onChange={(e) => set('city', e.target.value)} /></Field>
        <Field label="State" htmlFor="a-state"><Input id="a-state" autoComplete="address-level1" value={d.state} onChange={(e) => set('state', e.target.value)} /></Field>
        <Field label="ZIP" htmlFor="a-zip"><Input id="a-zip" autoComplete="postal-code" inputMode="numeric" value={d.postal_code} onChange={(e) => set('postal_code', e.target.value)} /></Field>
      </div>
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-sm font-medium text-ink-2">Delivery pin {d.lat == null && <span className="text-crimson">(required)</span>}</span>
          <Button type="button" size="sm" variant="ghost" onClick={locate}><LocateFixed />Use my location</Button>
        </div>
        <PinPicker value={d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null} onChange={(p) => setD((x) => ({ ...x, ...p }))} />
        <p className="mt-1 text-xs text-ink-3">Tap the map where the courier should arrive.</p>
      </div>
      <Field label="Instructions for the courier" htmlFor="a-inst"><Textarea id="a-inst" rows={2} value={d.instructions ?? ''} onChange={(e) => set('instructions', e.target.value.slice(0, 300))} placeholder="Side door by the barber pole" /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={d.is_default} onChange={(e) => set('is_default', e.target.checked)} />Make this my default address</label>
      {notice && <InlineNotice tone="neutral">{notice}</InlineNotice>}
      {save.error && <InlineNotice tone="warning">{errorMessage(save.error)}</InlineNotice>}
      <Button type="submit" block size="lg" loading={save.isPending} disabled={!valid}>Save address</Button>
    </form>
  )
}
