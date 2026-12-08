import * as React from 'react'
import { useNavigate } from 'react-router'
import { LocateFixed, Store as StoreIcon } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { StoreCard, hoursTable } from '@/components/store-gate'
import { useStores, useAddresses } from '@/lib/hooks'
import { useCart } from '@/lib/cart'
import { getPosition, geoErrorMessage } from '@/lib/geo'
import { rpc } from '@/lib/api'
import type { Store } from '@/lib/types'
import { toast } from 'sonner'

export default function Stores() {
  const addresses = useAddresses()
  const def = addresses.data?.find((a) => a.is_default)
  const [coords, setCoords] = React.useState<{ lat: number; lng: number } | null>(null)
  const origin = coords ?? (def ? { lat: def.lat, lng: def.lng } : null)
  const stores = useStores(origin)
  const { cart, setStore, count } = useCart()
  const navigate = useNavigate()
  const [confirm, setConfirm] = React.useState<Store | null>(null)
  const [locating, setLocating] = React.useState(false)
  const [geoError, setGeoError] = React.useState<string | null>(null)

  const choose = (s: Store) => {
    if (count > 0 && cart.storeId && cart.storeId !== s.id) { setConfirm(s); return }
    setStore(s.id, s.name)
    toast.success(`Shopping from ${s.name}`)
    navigate('/shop')
  }

  const nearest = async () => {
    setLocating(true)
    setGeoError(null)
    const pos = await getPosition()
    let at = origin
    if (pos.ok) { at = { lat: pos.lat, lng: pos.lng }; setCoords(at) }
    else if (!at) { setGeoError(geoErrorMessage(pos.reason)); setLocating(false); return }
    else setGeoError(`${geoErrorMessage(pos.reason)} Using your default address instead.`)
    try {
      const s = await rpc<Store | null>('nearest_open_store', { _lat: at!.lat, _lng: at!.lng })
      if (!s) toast.error('No stores are open right now.')
      else choose(s)
    } finally { setLocating(false) }
  }

  return (
    <div className="page">
      <PageHeader title="Supply stores" subtitle={origin ? 'Sorted by open now, then distance.' : 'Choose where your supplies come from.'} />
      <Button variant="accent" block size="lg" onClick={nearest} loading={locating}><LocateFixed />Use nearest open store</Button>
      {geoError && <InlineNotice tone="warning" className="mt-3">{geoError}</InlineNotice>}
      <div className="mt-5 space-y-3">
        {stores.isLoading ? <LoadingList rows={3} /> : stores.error ? <ErrorState error={stores.error} retry={() => stores.refetch()} />
          : !stores.data?.length ? <EmptyState icon={StoreIcon} title="No stores yet" body="Stores will appear here once they're added." />
          : stores.data.map((s) => (
            <details key={s.id} className="group">
              <summary className="list-none [&::-webkit-details-marker]:hidden">
                <StoreCard s={s} selected={cart.storeId === s.id} onSelect={() => choose(s)} />
              </summary>
              <div className="mx-3 -mt-2 rounded-b-xl border border-t-0 border-line bg-surface px-4 pb-3 pt-4 text-sm">
                <p className="eyebrow mb-1">Hours</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-ink-2">
                  {hoursTable(s).map((h) => <React.Fragment key={h.day}><dt>{h.day}</dt><dd className="text-right">{h.text}</dd></React.Fragment>)}
                </dl>
                {s.phone && <p className="mt-2 text-ink-3">Phone: <a className="font-medium text-ink" href={`tel:${s.phone}`}>{s.phone}</a></p>}
              </div>
            </details>
          ))}
      </div>
      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent title="Switch stores?" description={`Your cart has items from ${cart.storeName}. Switching to ${confirm?.name} will empty your cart.`}>
          <div className="flex gap-2">
            <Button variant="outline" block onClick={() => setConfirm(null)}>Keep cart</Button>
            <Button block onClick={() => { if (confirm) { setStore(confirm.id, confirm.name); setConfirm(null); navigate('/shop') } }}>Switch & empty cart</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
