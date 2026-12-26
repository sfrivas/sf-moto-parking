import test from 'node:test'
import assert from 'node:assert/strict'
import { searchPhoton } from '../src/photon.js'

const lng = -122.398964
const lat = 37.784185

function point(properties, coordinates = [lng, lat]) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates },
    properties: { city: 'San Francisco', ...properties },
  }
}

function results(features) {
  return Response.json({ type: 'FeatureCollection', features })
}

test('queries Photon with the San Francisco bounds and forwards cancellation', async (t) => {
  const signal = new AbortController().signal
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new URL(url)
    assert.equal(request.origin, 'https://photon.komoot.io')
    assert.equal(request.pathname, '/api/')
    assert.equal(request.searchParams.get('q'), 'Spin & Cafe')
    assert.equal(request.searchParams.get('bbox'), '-122.533607,37.706742,-122.347527,37.812056')
    assert.equal(options.signal, signal)
    return results([])
  })

  assert.deepEqual(await searchPhoton('Spin & Cafe', signal), [])
  assert.equal(fetch.mock.callCount(), 1)
})

test('converts GeoJSON addresses and named places into destinations', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    results([
      point({ housenumber: '690', street: 'Folsom St', postcode: '94107', type: 'house' }),
      point({
        name: 'SPIN San Francisco',
        housenumber: '690',
        street: 'Folsom Street',
        postcode: '94107',
        osm_key: 'leisure',
      }),
      point({ name: 'Mission Dolores Park', osm_key: 'leisure' }, [-122.4269, 37.7596]),
    ]),
  )
  const destinations = await searchPhoton('Destination')
  assert.equal(destinations.length, 3)
  const address = destinations.find((destination) => !destination.name)
  const venue = destinations.find((destination) => destination.name === 'SPIN San Francisco')
  const park = destinations.find((destination) => destination.name === 'Mission Dolores Park')

  assert.equal(address.address, '690 Folsom St')
  assert.equal(address.zip, '94107')
  assert.equal(address.lng, lng)
  assert.equal(address.lat, lat)
  assert.equal(venue.address, '690 Folsom Street')
  assert.equal(venue.zip, '94107')
  assert.ok(!park.address)
  assert.equal(park.lng, -122.4269)
  assert.equal(park.lat, 37.7596)
})

test('excludes other cities, missing city metadata, and invalid or out-of-bounds points', async (t) => {
  const valid = point({ name: 'Valid venue' })
  const malformed = { ...point({ name: 'No geometry' }), geometry: null }
  t.mock.method(globalThis, 'fetch', async () =>
    results([
      point({ name: 'Oakland venue', city: 'Oakland', county: 'San Francisco' }),
      point({ name: 'Missing city', city: undefined, county: 'San Francisco' }),
      point({ name: 'Too far north' }, [lng, 37.82]),
      point({ name: 'Too far south' }, [lng, 37.70]),
      point({ name: 'Too far east' }, [-122.34, lat]),
      point({ name: 'Too far west' }, [-122.54, lat]),
      point({ name: 'Invalid longitude' }, [null, lat]),
      malformed,
      valid,
    ]),
  )

  assert.deepEqual((await searchPhoton('Venue')).map(({ name }) => name), ['Valid venue'])
})

test('returns at most eight eligible results', async (t) => {
  const matches = Array.from({ length: 12 }, (_, index) => point({ name: `Venue ${index}` }))
  t.mock.method(globalThis, 'fetch', async () => results(matches))
  const destinations = await searchPhoton('Venue')
  assert.equal(destinations.length, 8)
  assert.equal(destinations[0].name, 'Venue 0')
  assert.equal(destinations[7].name, 'Venue 7')
})

test('skips empty and one-character queries', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => results([]))
  for (const query of ['', ' ', 'S', ' S ']) {
    assert.deepEqual(await searchPhoton(query), [])
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('handles HTTP failures without returning destinations', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('Unavailable', { status: 503 }))
  await assert.rejects(searchPhoton('Spin'), /503/)
})
