import * as React from 'react'
import L from 'leaflet'
import { config } from '@/lib/config'
import { cn } from '@/lib/utils'

export interface MapPoint { lat: number; lng: number; kind: 'store' | 'dest' | 'driver'; label: string; stale?: boolean }

const STYLE: Record<MapPoint['kind'], { bg: string; glyph: string; size: number }> = {
  store: { bg: '#1c1b1a', glyph: '🏪', size: 34 },
  dest: { bg: '#b4232f', glyph: '💈', size: 34 },
  driver: { bg: '#2e7a4d', glyph: '🚗', size: 38 },
}

function icon(p: MapPoint) {
  const s = STYLE[p.kind]
  return L.divIcon({
    className: '',
    html: `<div class="cd-marker" style="width:${s.size}px;height:${s.size}px;background:${p.stale ? '#9a9289' : s.bg};font-size:${s.size * 0.45}px" aria-label="${p.label}">${s.glyph}</div>`,
    iconSize: [s.size, s.size], iconAnchor: [s.size / 2, s.size / 2],
  })
}

/** Live delivery map. Tiles come from a configurable provider; markers render even without tiles. */
export function OrderMap({ points, className, route = true }: { points: MapPoint[]; className?: string; route?: boolean }) {
  const el = React.useRef<HTMLDivElement>(null)
  const map = React.useRef<L.Map | null>(null)
  const layer = React.useRef<L.LayerGroup | null>(null)
  const fitted = React.useRef(false)

  React.useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: false })
    if (config.mapTileUrl && config.mapTileUrl !== 'none') {
      L.tileLayer(config.mapTileUrl, { attribution: config.mapAttribution, maxZoom: 19 }).addTo(m)
    }
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    layer.current = L.layerGroup().addTo(m)
    map.current = m
    // A fresh map has no view yet: make the points effect fit it again (StrictMode/remounts recreate the map).
    fitted.current = false
    return () => { m.remove(); map.current = null; layer.current = null; fitted.current = false }
  }, [])

  const key = JSON.stringify(points)
  React.useEffect(() => {
    const m = map.current
    if (!m || !layer.current) return
    layer.current.clearLayers()
    for (const p of points) L.marker([p.lat, p.lng], { icon: icon(p), title: p.label, keyboard: false }).addTo(layer.current)
    const driver = points.find((p) => p.kind === 'driver')
    const store = points.find((p) => p.kind === 'store')
    const dest = points.find((p) => p.kind === 'dest')
    if (route && store && dest) {
      L.polyline([[store.lat, store.lng], [dest.lat, dest.lng]], { color: '#1c1b1a', weight: 3, opacity: 0.35, dashArray: '6 8' }).addTo(layer.current)
    }
    if (route && driver && (dest || store)) {
      const target = dest ?? store!
      L.polyline([[driver.lat, driver.lng], [target.lat, target.lng]], { color: '#2e7a4d', weight: 3, opacity: 0.55 }).addTo(layer.current)
    }
    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]))
    if (!points.length) return
    if (!fitted.current) {
      if (points.length === 1) m.setView(bounds.getCenter(), 14)
      else m.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 })
      fitted.current = true
    } else if (driver && !m.getBounds().contains([driver.lat, driver.lng])) {
      m.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, route])

  return <div ref={el} className={cn('h-56 w-full overflow-hidden rounded-[var(--radius-card)] border border-line sm:h-72', className)} role="img"
    aria-label={`Map showing ${points.map((p) => p.label).join(', ')}`} />
}

/** Click-to-place pin picker for addresses (no geocoder required). */
export function PinPicker({ value, onChange, className }: { value: { lat: number; lng: number } | null; onChange: (p: { lat: number; lng: number }) => void; className?: string }) {
  const el = React.useRef<HTMLDivElement>(null)
  const map = React.useRef<L.Map | null>(null)
  const marker = React.useRef<L.Marker | null>(null)
  const onChangeRef = React.useRef(onChange)
  onChangeRef.current = onChange

  React.useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { zoomControl: true, attributionControl: true })
    if (config.mapTileUrl && config.mapTileUrl !== 'none') L.tileLayer(config.mapTileUrl, { attribution: config.mapAttribution, maxZoom: 19 }).addTo(m)
    m.setView(value ? [value.lat, value.lng] : [33.7537, -84.3863], value ? 16 : 12)
    m.on('click', (e: L.LeafletMouseEvent) => onChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng }))
    map.current = m
    if (value) marker.current = L.marker([value.lat, value.lng], { icon: icon({ ...value, kind: 'dest', label: 'Delivery location' }) }).addTo(m)
    return () => { m.remove(); map.current = null; marker.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    const m = map.current
    if (!m) return
    if (!value) { marker.current?.remove(); marker.current = null; return }
    const pt: MapPoint = { ...value, kind: 'dest', label: 'Delivery location' }
    if (!marker.current) marker.current = L.marker([value.lat, value.lng], { icon: icon(pt) }).addTo(m)
    else marker.current.setLatLng([value.lat, value.lng])
    m.panTo([value.lat, value.lng])
  }, [value])

  return <div ref={el} className={cn('h-56 w-full overflow-hidden rounded-xl border border-line', className)} aria-label="Tap the map to set the delivery location" />
}
