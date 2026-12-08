import * as React from 'react'
import { rpc } from '@/lib/api'
import { kmBetween } from '@/lib/geo'

export type ShareState = { status: 'idle' | 'waiting' | 'sharing' | 'denied' | 'unavailable' | 'unsupported'; lastSentAt: number | null; error?: string }

const MIN_INTERVAL_MS = 15_000   // send at most every ~15 s…
const MAX_SILENCE_MS = 20_000    // …and at least every ~20 s while online (keeps location fresh for dispatch)
const MIN_MOVE_KM = 0.03

/** Shares the courier's location while online. Uses watchPosition (battery-friendly, no polling GPS). */
export function useLocationSharing(enabled: boolean) {
  const [state, setState] = React.useState<ShareState>({ status: 'idle', lastSentAt: null })
  const last = React.useRef<{ lat: number; lng: number; at: number } | null>(null)
  const latest = React.useRef<GeolocationPosition | null>(null)

  React.useEffect(() => {
    if (!enabled) { setState((s) => ({ ...s, status: 'idle' })); return }
    if (!('geolocation' in navigator)) { setState({ status: 'unsupported', lastSentAt: null }); return }
    setState((s) => ({ ...s, status: s.lastSentAt ? 'sharing' : 'waiting' }))

    const send = async (force = false) => {
      const p = latest.current
      if (!p) return
      const now = Date.now()
      const cur = { lat: p.coords.latitude, lng: p.coords.longitude }
      const prev = last.current
      if (!force && prev && now - prev.at < MIN_INTERVAL_MS) return
      if (!force && prev && now - prev.at < MAX_SILENCE_MS && kmBetween(prev, cur) < MIN_MOVE_KM) return
      last.current = { ...cur, at: now }
      try {
        await rpc('driver_update_location', { _lat: cur.lat, _lng: cur.lng, _accuracy_m: p.coords.accuracy, _heading: p.coords.heading })
        setState({ status: 'sharing', lastSentAt: now })
      } catch (e) {
        setState((s) => ({ ...s, error: (e as Error).message }))
      }
    }

    const watch = navigator.geolocation.watchPosition(
      (p) => { latest.current = p; void send(!last.current) },
      (err) => setState({ status: err.code === 1 ? 'denied' : 'unavailable', lastSentAt: last.current?.at ?? null }),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    )
    // Heartbeat: re-send the latest fix even when stationary so dispatch doesn't treat it as stale.
    const timer = setInterval(() => void send(), 5_000)
    return () => { navigator.geolocation.clearWatch(watch); clearInterval(timer) }
  }, [enabled])

  return state
}
