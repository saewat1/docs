// POST { query } → { results: [{ label, line1, city, state, postal_code, lat, lng }] }
// Uses Mapbox when MAPBOX_TOKEN is set; otherwise responds 501 and the app falls back to a map pin.
import { handler, json, userClient, HttpError } from '../_shared/http.ts'

Deno.serve(handler(async (req) => {
  await userClient(req)
  const token = Deno.env.get('MAPBOX_TOKEN')
  if (!token) throw new HttpError(501, 'Address search is not configured. Drop a pin on the map instead.')
  const { query } = await req.json()
  if (typeof query !== 'string' || query.trim().length < 4) throw new HttpError(400, 'Type a longer address.')
  const url = new URL('https://api.mapbox.com/search/geocode/v6/forward')
  url.searchParams.set('q', query.trim().slice(0, 200))
  url.searchParams.set('limit', '5')
  url.searchParams.set('types', 'address')
  url.searchParams.set('country', Deno.env.get('GEOCODE_COUNTRY') ?? 'us')
  url.searchParams.set('access_token', token)
  const res = await fetch(url)
  if (!res.ok) throw new HttpError(502, 'Address search is unavailable right now.')
  const data = await res.json()
  const results = (data.features ?? []).map((f: any) => {
    const c = f.properties?.context ?? {}
    return {
      label: f.properties?.full_address ?? f.properties?.name,
      line1: f.properties?.name,
      city: c.place?.name ?? '',
      state: c.region?.region_code ?? c.region?.name ?? '',
      postal_code: c.postcode?.name ?? '',
      lat: f.geometry?.coordinates?.[1],
      lng: f.geometry?.coordinates?.[0],
    }
  })
  return json(req, { results })
}))
