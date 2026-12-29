import assert from 'node:assert/strict'
import { chromium, webkit, devices } from 'playwright-core'
import { createServer } from 'vite'

// Exercise the official JS loader without sending a key or a query to Google.
function mockGoogle() {
  class BasicPlaceAutocompleteElement extends HTMLElement {
    constructor(options) {
      super()
      this.options = options
    }
    connectedCallback() {
      this.innerHTML = '<input placeholder="Search SF places or addresses">'
    }
  }
  customElements.define('gmp-basic-place-autocomplete', BasicPlaceAutocompleteElement)
  customElements.define(
    'gmp-place-details-place-request',
    class extends HTMLElement {
      static observedAttributes = ['place']
      attributeChangedCallback(name, oldValue, id) {
        const details = this.parentElement
        if (id === 'slow') {
          window.pendingDetails = details
          return
        }
        if (id === 'error') return details.dispatchEvent(new Event('gmp-error'))
        const lat = id === 'outside' ? 37.707 : 37.769479
        details.place = { location: { toJSON: () => ({ lat, lng: -122.408114 }) } }
        details.style.height = '92px'
        details.dispatchEvent(new Event('gmp-load'))
      }
    },
  )
  google.maps.importLibrary = async () => ({ BasicPlaceAutocompleteElement })
  google.maps.__ib__()
}

process.env.VITE_SEARCH_PROVIDER = 'google'
process.env.VITE_GOOGLE_MAPS_API_KEY = 'test-only'
const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } })
await server.listen()
try {
  for (const [engine, device] of [
    [chromium, 'Pixel 9'],
    [webkit, 'iPhone 17 Pro'],
  ]) {
    const browser = await engine.launch(
      engine === chromium
        ? { executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' }
        : {},
    )
    try {
      const page = await browser.newPage({ ...devices[device], reducedMotion: 'reduce' })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      const url = server.resolvedUrls.local[0]
      await page.route('**/*', (route) => {
        const request = new URL(route.request().url())
        if (request.origin === new URL(url).origin) return route.continue()
        if (
          request.hostname === 'maps.googleapis.com' &&
          request.searchParams.get('key') === 'test-only'
        )
          return route.fulfill({
            contentType: 'application/javascript',
            body: '(' + mockGoogle.toString() + ')()',
          })
        errors.push(request.hostname)
        return route.abort()
      })
      await page.goto(url)
      const picker = page.locator('gmp-basic-place-autocomplete')
      const select = (id) =>
        picker.evaluate((el, id) => {
          el.dispatchEvent(Object.assign(new Event('gmp-select'), { place: { id } }))
        }, id)
      assert.deepEqual(await picker.evaluate((el) => el.options.locationRestriction), {
        west: -122.533607,
        south: 37.706742,
        east: -122.347527,
        north: 37.812056,
      })
      await page.waitForSelector('.spot')
      await select('outside')
      assert.match(await page.innerText('#google-status'), /within San Francisco/)
      await select('error')
      assert.match(await page.innerText('#google-status'), /unavailable/)
      await select('slow')
      await page.tap('#reset')
      await page.evaluate(() => {
        window.pendingDetails.place = { location: { toJSON: () => ({ lat: 37.77, lng: -122.41 }) } }
        window.pendingDetails.dispatchEvent(new Event('gmp-load'))
      })
      assert.equal(await page.isVisible('.pin'), false)
      await select('290 Division')
      await page.waitForSelector('.pin')
      assert.match(await page.innerText('#caption'), /Nearest parking .* mi/)
      assert.ok(await page.isVisible('#google-card'))
      assert.ok(await page.locator('gmp-place-attribution').count())
      await page.tap('#metered')
      assert.match(await page.innerText('#metadata'), /Unmetered/)
      await page.setViewportSize({ width: 780, height: 360 })
      await page.waitForTimeout(250)
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
      await page.tap('#google-selection button')
      assert.equal(await page.isVisible('.pin'), false)
      assert.ok(await picker.isVisible())
      assert.deepEqual(errors, [])
      console.log(device, 'Google UI Kit (mocked) passed')
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
