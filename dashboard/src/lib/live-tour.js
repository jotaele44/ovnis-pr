// Pure helpers for the live globe: which finds the tour visits, in what order,
// and how far each hop is. Kept free of React and MapLibre so they are unit
// tested directly (live-tour.test.js).

const EARTH_RADIUS_KM = 6371

export function distanceKm(a, b) {
  if (!a || !b) return null
  const rad = (deg) => (deg * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLon = rad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function formatKm(km) {
  if (km == null || Number.isNaN(km)) return '—'
  if (km < 1) return '< 1 km'
  return `${Math.round(km).toLocaleString('en-US')} km`
}

const HOUR = 3600 * 1000

function timeOf(find) {
  const value = Date.parse(find.published_at || find.discovered_at || '')
  return Number.isNaN(value) ? 0 : value
}

// Hotness: the classifier score, fading over three days. A find with no date
// keeps half its score so it is visited, but after fresh ones.
export function hotness(find, now = Date.now()) {
  const t = timeOf(find)
  const ageHours = t ? Math.max(0, (now - t) / HOUR) : 36
  return (find.anomaly_score ?? 0) * Math.exp(-ageHours / 72)
}

// Tour stops: placed, not dismissed, hottest first. Only finds with a place
// can be flown to; the rest are counted as "without a place".
export function tourStops(finds, now = Date.now()) {
  return finds
    .filter((f) => f.place && f.review_state !== 'dismiss')
    .map((f) => ({ find: f, heat: hotness(f, now) }))
    .sort((a, b) => b.heat - a.heat || timeOf(b.find) - timeOf(a.find))
    .map((s) => s.find)
}

export function platformLabel(platform) {
  return (
    {
      news: 'News',
      reddit: 'Reddit',
      youtube: 'YouTube',
      tiktok: 'TikTok',
      x: 'X',
      instagram: 'Instagram',
      facebook: 'Facebook',
      web: 'Web',
    }[platform] || platform || 'Web'
  )
}

export function relativeTime(iso, now = Date.now()) {
  const t = Date.parse(iso || '')
  if (Number.isNaN(t)) return '—'
  const minutes = Math.round((now - t) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export const CATEGORY_COLOR = {
  uap: '#38bdf8',
  cryptid: '#f97316',
  sky: '#facc15',
}

export function categoryColor(category) {
  return CATEGORY_COLOR[category] || '#a78bfa'
}
