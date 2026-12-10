/**
 * Address search providers for the geocode edge function (runtime-agnostic, unit-tested).
 * Server-side keys: MAPBOX_TOKEN or MAPTILER_KEY (whichever is set; GEOCODER picks if both).
 */
export interface GeocodeResult { label: string; line1: string; city: string; state: string; postal_code: string; lat: number; lng: number }
export type Provider = 'mapbox' | 'maptiler'

export function pickProvider(env: (k: string) => string | undefined): { provider: Provider; key: string } | null {
  const want = env('GEOCODER')?.toLowerCase()
  const mapbox = env('MAPBOX_TOKEN')
  const maptiler = env('MAPTILER_KEY')
  if (want === 'maptiler' && maptiler) return { provider: 'maptiler', key: maptiler }
  if (want === 'mapbox' && mapbox) return { provider: 'mapbox', key: mapbox }
  if (mapbox) return { provider: 'mapbox', key: mapbox }
  if (maptiler) return { provider: 'maptiler', key: maptiler }
  return null
}

export function searchUrl(provider: Provider, key: string, query: string, country = 'us'): URL {
  const q = query.trim().slice(0, 200)
  if (provider === 'mapbox') {
    const url = new URL('https://api.mapbox.com/search/geocode/v6/forward')
    url.searchParams.set('q', q)
    url.searchParams.set('limit', '5')
    url.searchParams.set('types', 'address')
    url.searchParams.set('country', country)
    url.searchParams.set('access_token', key)
    return url
  }
  const url = new URL(`https://api.maptiler.com/geocoding/${encodeURIComponent(q)}.json`)
  url.searchParams.set('limit', '5')
  url.searchParams.set('types', 'address')
  url.searchParams.set('country', country)
  url.searchParams.set('key', key)
  return url
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)

export function parseResults(provider: Provider, data: any): GeocodeResult[] {
  const features: any[] = Array.isArray(data?.features) ? data.features : []
  const out = features.map((f): GeocodeResult => {
    if (provider === 'mapbox') {
      const c = f.properties?.context ?? {}
      return {
        label: f.properties?.full_address ?? f.properties?.name ?? '',
        line1: f.properties?.name ?? '',
        city: c.place?.name ?? '',
        state: c.region?.region_code ?? c.region?.name ?? '',
        postal_code: c.postcode?.name ?? '',
        lat: num(f.geometry?.coordinates?.[1]), lng: num(f.geometry?.coordinates?.[0]),
      }
    }
    // MapTiler (Mapbox-v5-style features): context entries are typed by their id prefix.
    const ctx: any[] = Array.isArray(f.context) ? f.context : []
    const find = (...types: string[]) => ctx.find((c) => types.some((t) => String(c.id ?? '').startsWith(`${t}.`)))
    const region = find('region', 'subregion')
    const street = [f.address, f.text].filter(Boolean).join(' ')
    const center = Array.isArray(f.center) ? f.center : f.geometry?.coordinates
    return {
      label: f.place_name ?? street,
      line1: street || (f.place_name ?? '').split(',')[0],
      city: find('municipality', 'place', 'locality')?.text ?? '',
      state: (region?.short_code ?? region?.ref_code ?? '').replace(/^[A-Z]{2}-/i, '').toUpperCase() || region?.text || '',
      postal_code: find('postal_code', 'postcode')?.text ?? '',
      lat: num(center?.[1]), lng: num(center?.[0]),
    }
  })
  return out.filter((r) => r.line1 && Number.isFinite(r.lat) && Number.isFinite(r.lng))
}
