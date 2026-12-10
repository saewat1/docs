import { describe, expect, it } from 'vitest'
import { parseResults, pickProvider, searchUrl } from '../../supabase/functions/_shared/geocode-providers'

describe('geocoder selection', () => {
  const env = (vars: Record<string, string>) => (k: string) => vars[k]
  it('uses whichever key is configured, GEOCODER breaks ties, none → null', () => {
    expect(pickProvider(env({}))).toBeNull()
    expect(pickProvider(env({ MAPTILER_KEY: 'mt' }))).toEqual({ provider: 'maptiler', key: 'mt' })
    expect(pickProvider(env({ MAPBOX_TOKEN: 'mb', MAPTILER_KEY: 'mt' }))?.provider).toBe('mapbox')
    expect(pickProvider(env({ MAPBOX_TOKEN: 'mb', MAPTILER_KEY: 'mt', GEOCODER: 'maptiler' }))?.provider).toBe('maptiler')
  })
  it('builds provider URLs with the query safely encoded', () => {
    const mt = searchUrl('maptiler', 'k', '123 Main St / Apt 4?')
    expect(mt.pathname).toBe('/geocoding/123%20Main%20St%20%2F%20Apt%204%3F.json')
    expect(mt.searchParams.get('key')).toBe('k')
    expect(searchUrl('mapbox', 't', 'x'.repeat(500)).searchParams.get('q')).toHaveLength(200)
  })
})

describe('parsing (sample responses shaped like each provider’s documented format)', () => {
  it('Mapbox v6', () => {
    const r = parseResults('mapbox', { features: [{
      geometry: { coordinates: [-84.388, 33.749] },
      properties: { name: '55 Trinity Ave SW', full_address: '55 Trinity Ave SW, Atlanta, Georgia 30303, United States',
        context: { place: { name: 'Atlanta' }, region: { name: 'Georgia', region_code: 'GA' }, postcode: { name: '30303' } } },
    }] })
    expect(r).toEqual([{ label: '55 Trinity Ave SW, Atlanta, Georgia 30303, United States', line1: '55 Trinity Ave SW',
      city: 'Atlanta', state: 'GA', postal_code: '30303', lat: 33.749, lng: -84.388 }])
  })
  it('MapTiler', () => {
    const r = parseResults('maptiler', { features: [{
      center: [-84.388, 33.749], text: 'Trinity Avenue Southwest', address: '55',
      place_name: '55 Trinity Avenue Southwest, Atlanta, Georgia 30303, United States',
      context: [{ id: 'postal_code.1', text: '30303' }, { id: 'municipality.2', text: 'Atlanta' },
                { id: 'region.3', text: 'Georgia', short_code: 'US-GA' }, { id: 'country.4', text: 'United States' }],
    }] })
    expect(r[0]).toMatchObject({ line1: '55 Trinity Avenue Southwest', city: 'Atlanta', state: 'GA', postal_code: '30303', lat: 33.749 })
  })
  it('drops results without coordinates or a street line', () => {
    expect(parseResults('maptiler', { features: [{ text: 'Somewhere' }, { center: [1, 2] }] })).toEqual([])
    expect(parseResults('mapbox', null)).toEqual([])
  })
})
