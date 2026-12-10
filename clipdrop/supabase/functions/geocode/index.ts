// POST { query } → { results: [{ label, line1, city, state, postal_code, lat, lng }] }
// Uses Mapbox (MAPBOX_TOKEN) or MapTiler (MAPTILER_KEY); with neither it responds 501
// and the app falls back to dropping a pin on the map.
import { handler, json, userClient, HttpError } from '../_shared/http.ts'
import { parseResults, pickProvider, searchUrl } from '../_shared/geocode-providers.ts'

Deno.serve(handler(async (req) => {
  await userClient(req) // signed-in users only (keeps the paid API from being used anonymously)
  const p = pickProvider((k) => Deno.env.get(k))
  if (!p) throw new HttpError(501, 'Address search is not configured. Drop a pin on the map instead.')
  const { query } = await req.json()
  if (typeof query !== 'string' || query.trim().length < 4) throw new HttpError(400, 'Type a longer address.')
  const res = await fetch(searchUrl(p.provider, p.key, query, Deno.env.get('GEOCODE_COUNTRY') ?? 'us'))
  if (!res.ok) throw new HttpError(502, 'Address search is unavailable right now.')
  return json(req, { results: parseResults(p.provider, await res.json()) })
}))
