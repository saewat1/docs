import { describe, expect, it } from 'vitest'
import { money, percent, km, firstName } from '../../src/lib/format'
import { DRIVER_NEXT, isActive, isLive, stepIndex } from '../../src/lib/status'
import { kmBetween } from '../../src/lib/geo'

describe('format', () => {
  it('formats integer cents as dollars', () => {
    expect(money(499)).toBe('$4.99')
    expect(money(0)).toBe('$0.00')
    expect(money(123456)).toBe('$1,234.56')
    expect(money(null)).toBe('—')
  })
  it('formats basis points as percent', () => {
    expect(percent(890)).toBe('8.9%')
    expect(percent(800)).toBe('8%')
  })
  it('km and first names', () => {
    expect(km(1.234)).toBe('1.2 km')
    expect(firstName('  Ada  Lovelace ')).toBe('Ada')
    expect(firstName(null)).toBe('')
  })
})

describe('driver steps mirror the server lifecycle', () => {
  it('walks accepted → at_store → picked_up → en_route → delivered', () => {
    const path: string[] = ['accepted']
    let s = DRIVER_NEXT.accepted
    while (s) { path.push(s.to); s = DRIVER_NEXT[s.to] }
    expect(path).toEqual(['accepted', 'at_store', 'picked_up', 'en_route', 'delivered'])
  })
  it('classifies statuses', () => {
    expect(isActive('en_route')).toBe(true)
    expect(isActive('searching')).toBe(false)
    expect(isLive('searching')).toBe(true)
    expect(isLive('delivered')).toBe(false)
    expect(stepIndex('delivered')).toBeGreaterThan(stepIndex('en_route'))
  })
})

describe('geo', () => {
  it('computes haversine distance', () => {
    // ~1.11 km per 0.01° latitude
    expect(kmBetween({ lat: 33.75, lng: -84.39 }, { lat: 33.76, lng: -84.39 })).toBeCloseTo(1.11, 1)
  })
})
