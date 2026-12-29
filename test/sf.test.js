import test from 'node:test'
import assert from 'node:assert/strict'
import { isSanFrancisco } from '../src/sf.js'

test('Google selections must be inside both the search rectangle and San Francisco', () => {
  assert.equal(isSanFrancisco({ lat: 37.769479, lng: -122.408114 }), true)
  assert.equal(isSanFrancisco({ lat: 37.707, lng: -122.46 }), false)
  assert.equal(isSanFrancisco({ lat: 37.82, lng: -122.38 }), false)
  assert.equal(isSanFrancisco({ lat: NaN, lng: -122.38 }), false)
})
