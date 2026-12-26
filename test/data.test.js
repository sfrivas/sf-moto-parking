import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { searchDestinations } from '../src/destinations.js'
import { searchAddresses } from '../src/addresses.js'
import { miles, nearest } from '../src/geo.js'

const parking = JSON.parse(await readFile('public/parking.json'))
global.fetch = async (url) => {
  assert.match(url, /^\/addresses\/[a-z0-9-]+\.json$/)
  return new Response(await readFile('public' + url))
}

test('snapshot includes both official layers and keeps missing capacity distinct', () => {
  assert.equal(parking.filter((p) => p.metered).length, 1962)
  assert.equal(parking.filter((p) => !p.metered).length, 144)
  assert.equal(parking.filter((p) => p.spaces === null).length, 1)
  assert.equal(
    parking.reduce((sum, p) => sum + (p.spaces ?? 0), 0),
    2615,
  )
  assert.equal(new Set(parking.map((p) => p.id)).size, parking.length)
})

test('typeahead accepts partial and pasted SF addresses, excludes other cities', async () => {
  assert.equal((await searchAddresses('555 Cali'))[0].address, '555 California St')
  assert.equal(
    (await searchAddresses('555 California Street, San Francisco, CA 94104'))[0].address,
    '555 California St',
  )
  assert.deepEqual(await searchAddresses('555 California Street, Oakland'), [])
  assert.deepEqual(await searchAddresses('1600 Amphitheatre Pkwy'), [])
})

test('great-circle distance in miles and nearest SF meter', async () => {
  const a = { lat: 0, lng: 0 }
  assert.equal(miles(a, a), 0)
  assert.ok(Math.abs(miles(a, { lat: 0, lng: 1 }) - 69.093) < 0.001)
  const [target] = await searchAddresses('101 Market St')
  const result = nearest(target, parking)
  assert.equal(result.address, '10 Spear St')
  assert.equal(miles(target, result).toFixed(2), '0.03')
  assert.equal(
    nearest(
      target,
      parking.filter((p) => !p.metered),
    ).metered,
    false,
  )
})

test('place prefixes include SPIN alongside street matches and route to 690 Folsom', async () => {
  const results = await searchDestinations('Sp')
  const [spin] = results
  assert.equal(spin.name, 'SPIN San Francisco')
  assert.equal(spin.address, '690 Folsom St #100')
  assert.equal(spin.zip, '94107')
  assert.ok(results.some((item) => !item.name))
  const [street] = await searchAddresses('690 Folsom St')
  assert.equal(miles(street, spin), 0)
  assert.equal(nearest(spin, parking).address, '86 Kaplan Ln')
  assert.equal((await searchDestinations('sPiN san fran'))[0].name, spin.name)
  assert.deepEqual(await searchDestinations('SPIN Seattle'), [])
  assert.equal((await searchDestinations('555 California St'))[0].address, '555 California St')
})

test('place search covers landmarks and businesses beyond the featured venue', async () => {
  const [park] = await searchDestinations('Oracle Par')
  assert.equal(park.name, 'Oracle Park')
  assert.ok(park.lat > 37.77 && park.lat < 37.79 && park.lng > -122.4 && park.lng < -122.38)
  assert.ok(
    (await searchDestinations('Blue Bottle')).some((p) => p.name?.startsWith('Blue Bottle')),
  )
  const results = await searchDestinations('spin')
  assert.equal(results.filter((p) => p.address.startsWith('690 Folsom St')).length, 1)
  assert.ok((await searchDestinations('Market St'))[0].address.endsWith('Market St'))
})
