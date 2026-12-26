import { loadFile, MAX_RESULTS, normalize, searchAddresses } from './addresses.js'
import landmarks from './landmarks.js'

// Anchor the venue at the same city address point as a street search for 690 Folsom.
const featured = [
  [
    'SPIN San Francisco',
    '690 Folsom St #100',
    '94107',
    37.784185,
    -122.398964,
    ['SPIN SF', 'Spin'],
  ],
  ...landmarks,
]

function matchPlaces(rows, query, priority) {
  const matches = []
  for (const [name, address, zip, lat, lng, aliases = []] of rows) {
    const names = [name, ...aliases].map(normalize)
    if (!names.some((key) => key.startsWith(query))) continue
    const rank = names.includes(query) ? 0 : priority
    matches.push({ name, address, zip, lat, lng, rank })
  }
  return matches
}

async function searchPlaces(query) {
  if (query.length < 2 || !/^[A-Z0-9]/.test(query)) return []
  const letter = query[0].toLowerCase()
  const businesses = await loadFile('places-' + letter + '.json').catch(() => [])
  const matches = [...matchPlaces(featured, query, 1), ...matchPlaces(businesses, query, 2)]
  const unique = new Map()
  for (const place of matches) {
    // The business registry can list a shorter name at the same street address.
    const baseName = normalize(place.name).replace(/ (SAN FRANCISCO|SF|LLC|INC)$/, '')
    const key = baseName + '|' + normalize(place.address.split('#')[0])
    if (!unique.has(key)) unique.set(key, place)
  }
  return [...unique.values()].sort(
    (a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name),
  )
}

export async function searchDestinations(input) {
  const query = normalize(input)
  const [addresses, places] = await Promise.all([searchAddresses(input), searchPlaces(query)])
  if (!places.length) return addresses
  if (!addresses.length) return places.slice(0, MAX_RESULTS)
  // Leave room for both kinds of result when a prefix is ambiguous.
  const looksLikeAddress =
    /^\d| (ST|STREET|AVE|AVENUE|BLVD|BOULEVARD|RD|ROAD|DR|DRIVE|LN|LANE)$/.test(query)
  const addressFirst = looksLikeAddress && places[0].rank !== 0
  const [first, second] = addressFirst ? [addresses, places] : [places, addresses]
  const count = Math.max(5, MAX_RESULTS - second.length)
  return [...first.slice(0, count), ...second].slice(0, MAX_RESULTS)
}
