import { describe, expect, it } from 'vitest'
import { distanceKm, formatKm, hotness, relativeTime, tourStops } from './live-tour'

const NOW = Date.parse('2026-11-29T12:00:00Z')
const place = (lat, lon) => ({ name: 'x', lat, lon })

describe('live tour', () => {
  it('measures great-circle distance', () => {
    // San Juan to Havana is about 1,820 km.
    const km = distanceKm({ lat: 18.4655, lon: -66.1057 }, { lat: 23.1136, lon: -82.3666 })
    expect(km).toBeGreaterThan(1750)
    expect(km).toBeLessThan(1900)
    expect(distanceKm(null, { lat: 0, lon: 0 })).toBeNull()
    expect(formatKm(16000)).toBe('16,000 km')
    expect(formatKm(null)).toBe('—')
  })

  it('visits only placed, undismissed finds, hottest first', () => {
    const finds = [
      { find_id: 'old', anomaly_score: 0.9, place: place(18, -66), published_at: '2026-11-20T12:00:00Z' },
      { find_id: 'fresh', anomaly_score: 0.6, place: place(18, -66), published_at: '2026-11-29T11:00:00Z' },
      { find_id: 'unplaced', anomaly_score: 1, place: null, published_at: '2026-11-29T11:00:00Z' },
      { find_id: 'dismissed', anomaly_score: 1, place: place(18, -66), review_state: 'dismiss', published_at: '2026-11-29T11:00:00Z' },
    ]
    expect(tourStops(finds, NOW).map((f) => f.find_id)).toEqual(['fresh', 'old'])
  })

  it('fades hotness with age', () => {
    const fresh = hotness({ anomaly_score: 1, published_at: '2026-11-29T12:00:00Z' }, NOW)
    const dayOld = hotness({ anomaly_score: 1, published_at: '2026-11-28T12:00:00Z' }, NOW)
    expect(fresh).toBeCloseTo(1)
    expect(dayOld).toBeLessThan(fresh)
  })

  it('formats relative time', () => {
    expect(relativeTime('2026-11-29T11:30:00Z', NOW)).toBe('30m ago')
    expect(relativeTime('2026-11-28T12:00:00Z', NOW)).toBe('24h ago')
    expect(relativeTime('nope', NOW)).toBe('—')
  })
})
