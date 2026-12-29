import MultiPolygon from 'ol/geom/MultiPolygon.js'
import county from './data/sf-county.json' with { type: 'json' }

import { bounds } from './geo.js'

const boundary = /* @__PURE__ */ new MultiPolygon(county.features[0].geometry.coordinates)

// The picker supports a rectangle only. The southern edge includes part of Daly City.
export function isSanFrancisco({ lat, lng }) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= bounds.south &&
    lat <= bounds.north &&
    lng >= bounds.west &&
    lng <= bounds.east &&
    boundary.intersectsCoordinate([lng, lat])
  )
}
