const source = 'openmaptiles'
const assets = `${import.meta.env?.BASE_URL ?? '/'}map`
const name = ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]
const named = ['any', ['has', 'name:en'], ['has', 'name_en'], ['has', 'name']]
const line = ['==', ['geometry-type'], 'LineString']
const polygon = ['==', ['geometry-type'], 'Polygon']
const point = ['==', ['geometry-type'], 'Point']
const classes = (...values) => ['in', ['get', 'class'], ['literal', values]]
const ramp = ['==', ['get', 'ramp'], 1]
const zoom = (...stops) => ['interpolate', ['exponential', 1.35], ['zoom'], ...stops]
const layer = (id, type, sourceLayer, properties) => ({
  id, type, source, 'source-layer': sourceLayer, ...properties,
})

const palette = {
  land: '#eeece7',
  developed: '#ece9e2',
  park: '#d7e8d4',
  wood: '#d0e4cf',
  green: '#deebd8',
  wetland: '#d6e9df',
  sand: '#f2ebd7',
  water: '#cce6ef',
  street: '#fffefa',
  streetEdge: '#d9d7d0',
  building: '#dcd7cc',
  highway: '#fff2cc',
  highwayEdge: '#e0d5ba',
  neighborhood: '#626661',
  roadLabel: '#646965',
  waterLabel: '#54808e',
  parkLabel: '#5a775d',
}

const fill = (id, sourceLayer, color, filter) => layer(id, 'fill', sourceLayer, {
  filter, paint: { 'fill-color': color },
})

const label = (id, sourceLayer, minzoom, maxzoom, filter, layout, color, halo = '#f8f7f4') =>
  layer(id, 'symbol', sourceLayer, {
    minzoom,
    maxzoom,
    filter: ['all', named, filter],
    layout: {
      'text-field': name,
      'text-font': ['Inter Variable Regular'],
      'text-padding': 3,
      ...layout,
    },
    paint: {
      'text-color': color,
      'text-halo-color': halo,
      'text-halo-width': 1.05,
      'text-halo-blur': 0.35,
    },
  })

const roadGroups = [
  {
    id: 'local',
    filter: ['all', classes('minor', 'street', 'street_limited', 'service', 'track', 'pedestrian'), ['!', ramp]],
    minzoom: 11.5,
    width: [11.5, 0.55, 12.5, 1.15, 14, 2.25, 16, 5.8, 19, 22],
  },
  {
    id: 'connector',
    filter: ['all', classes('secondary', 'tertiary'), ['!', ramp]],
    minzoom: 10,
    width: [10, 0.75, 12.5, 1.85, 15, 3.5, 17, 9.5, 19, 27],
  },
  {
    id: 'ramps',
    filter: ['all', classes('motorway', 'trunk', 'primary', 'secondary', 'tertiary'), ramp],
    minzoom: 12,
    width: [12, 0.7, 14, 1.45, 16, 4, 19, 11],
    major: true,
  },
  {
    id: 'arterial',
    filter: ['all', classes('motorway', 'trunk', 'primary'), ['!', ramp]],
    minzoom: 10,
    width: [10, 1.1, 12.5, 2.5, 15, 4.2, 17, 12, 19, 32],
    major: true,
  },
]

const road = (group, section, casing) => {
  const offset = section === 'bridge' ? 1.25 : 0.8
  const width = casing ? group.width.map((value, index) => index % 2 ? value + offset : value) : group.width
  return layer(`${section}-${group.id}${casing ? '-casing' : ''}`, 'line', 'transportation', {
    minzoom: group.minzoom,
    filter: [
      'all',
      line,
      group.filter,
      section === 'surface'
        ? ['!', ['in', ['get', 'brunnel'], ['literal', ['bridge', 'tunnel']]]]
        : ['==', ['get', 'brunnel'], section],
    ],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': casing
        ? group.major ? palette.highwayEdge : palette.streetEdge
        : group.major ? palette.highway : palette.street,
      'line-width': zoom(...width),
      ...(section === 'tunnel' ? { 'line-opacity': 0.65 } : {}),
    },
  })
}

const roadLayers = (section) => [
  ...roadGroups.map((group) => road(group, section, true)),
  ...roadGroups.map((group) => road(group, section, false)),
]

const districtLayout = {
  'text-font': ['Inter Variable Bold'],
  'text-size': zoom(11.7, 9.75, 13, 11, 15, 12.25, 19, 14),
  'text-transform': 'uppercase',
  'text-letter-spacing': 0.14,
  'text-max-width': 13,
  'text-padding': 6,
}

const parkLayout = {
  'text-font': ['Inter Variable Italic'],
  'text-size': zoom(11.7, 10.5, 15, 12, 19, 14),
  'text-max-width': 12,
}

const streetLabel = (id, minzoom, filter, size) => label(id, 'transportation_name', minzoom, 24,
  ['all', line, filter],
  {
    'symbol-placement': 'line',
    'symbol-spacing': 360,
    'text-max-angle': 28,
    'text-size': size,
  },
  palette.roadLabel,
)

export default {
  version: 8,
  name: 'San Francisco streets',
  metadata: { 'ol:webfonts': false },
  sources: {
    [source]: {
      type: 'vector',
      tiles: [`${assets}/tiles/{z}/{x}/{y}.pbf`],
      bounds: [-122.65, 37.63, -122.26, 37.9],
      minzoom: 10,
      maxzoom: 14,
      tileSize: 256,
      attribution: '<a href="https://openfreemap.org/">OpenFreeMap</a> · © <a href="https://openmaptiles.org/">OpenMapTiles</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    },
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': palette.land } },
    fill('developed-land', 'landuse', palette.developed, classes('residential', 'industrial', 'commercial', 'retail')),
    fill('green-land', 'landcover', palette.green, classes('grass', 'scrub')),
    fill('park-land', 'park', palette.park, ['all', polygon, ['!', classes('historic')]]),
    fill('recreation-land', 'landuse', palette.park, classes('cemetery', 'pitch', 'recreation_ground')),
    fill('wooded-land', 'landcover', palette.wood, classes('wood')),
    fill('wetland', 'landcover', palette.wetland, classes('wetland')),
    fill('sand', 'landcover', palette.sand, classes('sand')),
    layer('waterways', 'line', 'waterway', {
      filter: ['!=', ['get', 'brunnel'], 'tunnel'],
      minzoom: 12,
      paint: { 'line-color': palette.water, 'line-width': zoom(12, 0.7, 14, 1.3, 18, 5) },
    }),
    fill('water', 'water', palette.water, ['!=', ['get', 'brunnel'], 'tunnel']),
    layer('buildings', 'fill', 'building', {
      minzoom: 15.25,
      paint: {
        'fill-color': palette.building,
        'fill-opacity': zoom(15.25, 0.15, 17, 0.56, 19, 0.85),
      },
    }),
    ...roadLayers('tunnel'),
    layer('trails', 'line', 'transportation', {
      minzoom: 14,
      filter: ['all', line, classes('path'), ['!', ['in', ['get', 'subclass'], ['literal', ['steps']]]]],
      paint: {
        'line-color': '#acb5a8',
        'line-opacity': zoom(14, 0.32, 16, 0.65, 19, 0.9),
        'line-width': zoom(14, 0.65, 16, 0.9, 19, 2),
        'line-dasharray': [2, 2],
      },
    }),
    ...roadLayers('surface'),
    ...roadLayers('bridge'),
    streetLabel('local-street-names', 14.1, classes('minor', 'street', 'street_limited', 'service'),
      zoom(14.1, 10, 16, 11, 19, 13)),
    streetLabel('connector-names', 13.2, classes('tertiary'), zoom(13.2, 9.75, 16, 12, 19, 14)),
    streetLabel('arterial-names', 12.05, classes('motorway', 'trunk', 'primary', 'secondary'),
      zoom(12.05, 9.5, 16, 12, 19, 14)),
    label('bay-names', 'water_name', 10, 24, point, {
      'text-font': ['Inter Variable Italic'],
      'text-size': zoom(10, 12, 13, 16, 17, 18),
      'text-letter-spacing': 0.08,
    }, palette.waterLabel, palette.water),
    label('city-names', 'place', 10, 12.55, classes('city', 'town'), {
      'text-font': ['Inter Variable Bold'],
      'text-size': zoom(10, 13, 12, 17, 12.55, 15),
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 30],
    }, '#4a5657'),
    label('district-names', 'place', 11.65, 13.7,
      classes('suburb'), districtLayout, palette.neighborhood),
    label('overview-neighborhood-names', 'overview', 11.65, 13.7,
      classes('neighborhood'), districtLayout, palette.neighborhood),
    label('neighborhood-names', 'place', 13.7, 24,
      classes('suburb', 'quarter', 'neighbourhood'),
      {
        ...districtLayout,
        'symbol-sort-key': ['match', ['get', 'class'], 'suburb', 0, 'quarter', 1, 2],
      },
      palette.neighborhood,
    ),
    label('regional-park-names', 'park', 13.25, 24, ['all', point, ['!', classes('historic')]], {
      ...parkLayout,
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 30],
    }, palette.parkLabel, palette.park),
    label('city-park-names', 'overview', 11.65, 24,
      classes('park'), parkLayout, palette.parkLabel, palette.park),
  ],
}
