import { bounds as area } from './geo.js'

// Photon expects longitude, latitude, in southwest then northeast order.
const bounds = [area.west, area.south, area.east, area.north]

function destination(feature) {
  const p = feature?.properties
  const point = feature?.geometry
  if (p?.city !== 'San Francisco' || point?.type !== 'Point' || !Array.isArray(point.coordinates))
    return null
  const [lng, lat] = point.coordinates
  const [west, south, east, north] = bounds
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lng < west ||
    lng > east ||
    lat < south ||
    lat > north
  )
    return null

  const address = [p.housenumber, p.street].filter(Boolean).join(' ')
  const name = p.name !== address && p.type !== 'street' ? p.name : undefined
  if (!name && !address && !p.name) return null
  return { name, address: name ? address : address || p.name, zip: p.postcode, lat, lng }
}

export async function searchPhoton(query, signal) {
  query = query.trim()
  if (query.length < 2) return []
  const url = new URL('https://photon.komoot.io/api/')
  url.search = new URLSearchParams({
    q: query,
    bbox: bounds.join(','),
    lang: 'en',
    // Short prefixes often return many street segments before named venues.
    limit: query.length <= 3 ? '32' : '12',
  })
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Photon search failed (' + response.status + ')')
  const { features } = await response.json()
  const matches = new Map()
  for (const feature of features) {
    const item = destination(feature)
    if (!item) continue
    const key = [item.name, item.address || item.lat].join('|').toLowerCase()
    if (!matches.has(key)) matches.set(key, item)
  }
  // Prefer a precise entrance over a street midpoint for ambiguous prefixes.
  const results = [...matches.values()]
  if (!/^\d/.test(query) && query.length <= 4) {
    const priority = (item) => {
      if (!item.name || !/^\d/.test(item.address)) return 2
      // For short prefixes, surface explicitly SF-branded venues first.
      return /\b(SF|San Francisco)$/i.test(item.name) ? 0 : 1
    }
    results.sort((a, b) => priority(a) - priority(b))
  }
  return results.slice(0, 8)
}
