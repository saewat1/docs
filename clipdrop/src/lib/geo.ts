export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371.0088
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

export type GeoResult = { ok: true; lat: number; lng: number; accuracy: number } | { ok: false; reason: 'denied' | 'unavailable' | 'timeout' | 'unsupported' }

export function getPosition(timeout = 10_000): Promise<GeoResult> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve({ ok: false, reason: 'unsupported' })
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ ok: true, lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => resolve({ ok: false, reason: e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable' }),
      { enableHighAccuracy: false, timeout, maximumAge: 60_000 },
    )
  })
}

export const geoErrorMessage = (reason: string) =>
  reason === 'denied' ? 'Location permission is blocked. Enable it for this site in your browser settings.'
    : reason === 'unsupported' ? 'This browser does not support location.'
    : "We couldn't get your location. Try again outdoors or check that location services are on."

export function directionsUrl(lat: number, lng: number, provider: 'google' | 'apple' = 'google') {
  return provider === 'apple'
    ? `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`
}
