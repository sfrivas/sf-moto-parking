export const bounds = { west: -122.533607, south: 37.706742, east: -122.347527, north: 37.812056 }

const radians = Math.PI / 180

export function miles(a, b) {
  const dLat = (a.lat - b.lat) * radians
  const dLng = (a.lng - b.lng) * radians
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(dLng / 2) ** 2
  return 3958.76 * 2 * Math.asin(Math.sqrt(h))
}

export function nearest(destination, locations) {
  let distance = Infinity,
    parking = null
  for (const location of locations) {
    const d = miles(destination, location)
    if (d < distance) {
      distance = d
      parking = location
    }
  }
  return parking
}
