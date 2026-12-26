import assert from 'node:assert/strict'
import { chromium, devices, webkit } from 'playwright-core'

const appUrl = process.env.APP_URL || 'http://localhost:5173'
const appOrigin = new URL(appUrl).origin
const imageryTile = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMITg4GAAIWAQrL4uh0AAAAAElFTkSuQmCC',
  'base64',
)

function point(properties, coordinates) {
  return {
    type: 'Feature',
    properties: { city: 'San Francisco', ...properties },
    geometry: { type: 'Point', coordinates },
  }
}

const queries = new Map([
  ['nearby', [point({ name: 'Nearby venue' }, [-122.398904498, 37.784600899])]],
  ['123 seattle, wa', [point({ name: 'Seattle venue', city: 'Seattle' }, [-122.33, 47.6])]],
  [
    'sp',
    [
      point({ name: 'Spear Street', type: 'street' }, [-122.3922, 37.7917]),
      ...Array.from({ length: 6 }, (_, i) => point({ name: 'Sp example ' + i }, [-122.41, 37.78])),
      point(
        {
          name: 'SPIN San Francisco',
          housenumber: '690',
          street: 'Folsom St #100',
          postcode: '94107',
        },
        [-122.398964, 37.784185],
      ),
    ],
  ],
  ['555 cal', [point({ housenumber: '555', street: 'California St' }, [-122.403518, 37.79258])]],
])

const chrome = ['.brand', '#search', '#info', '#basemap', '#controls', '#legend', '#details']
const controls = [
  '#address',
  '#clear',
  '#info',
  '#streets',
  '#satellite',
  '#reset',
  '#plus',
  '#minus',
  '#metered',
  '#unmetered',
  '#close',
  '#directions',
]

async function checkLayout(page, panels = chrome, buttons = controls) {
  const failures = await page.evaluate(
    ({ panels, buttons }) => {
      const visible = (selector) => {
        const element = document.querySelector(selector)
        if (!element?.getClientRects().length || getComputedStyle(element).visibility === 'hidden')
          return null
        return { selector, element, rect: element.getBoundingClientRect() }
      }
      const failures = []
      const { clientWidth, clientHeight, scrollWidth, scrollHeight } = document.documentElement
      if (scrollWidth > clientWidth + 1 || scrollHeight > clientHeight + 1)
        failures.push(
          `document overflow ${scrollWidth}×${scrollHeight} in ${clientWidth}×${clientHeight}`,
        )
      const boxes = panels.map(visible).filter(Boolean)
      for (const [index, { selector, rect }] of boxes.entries()) {
        if (
          rect.left < -1 ||
          rect.top < -1 ||
          rect.right > clientWidth + 1 ||
          rect.bottom > clientHeight + 1
        )
          failures.push(`${selector} extends beyond the viewport`)
        for (const other of boxes.slice(index + 1)) {
          const width =
            Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left)
          const height =
            Math.min(rect.bottom, other.rect.bottom) - Math.max(rect.top, other.rect.top)
          if (width > 1 && height > 1) failures.push(`${selector} overlaps ${other.selector}`)
        }
      }
      for (const { selector, element, rect } of buttons.map(visible).filter(Boolean)) {
        if (rect.width < 44 || rect.height < 44) failures.push(selector + ' is smaller than 44px')
        const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        if (!element.contains(top)) failures.push(`${selector} is covered at its center`)
      }
      return failures
    },
    { panels, buttons },
  )
  assert.deepEqual(failures, [], failures.join('\n'))
}

async function checkResultLayout(page) {
  // The DOM card changes immediately, while OpenLayers applies the new view on its next frame.
  await page.waitForFunction(() => {
    const map = document.querySelector('#map').getBoundingClientRect()
    return ['.selected', '.pin', '.distance'].every((selector) => {
      const r = document.querySelector(selector).getBoundingClientRect()
      return (
        r.top >= map.top && r.bottom <= map.bottom && r.left >= map.left && r.right <= map.right
      )
    })
  })
  await checkLayout(page, [...chrome, '.selected', '.distance', '.pin'])
}

async function checkPhone(browser, name) {
  const phone = devices[name]
  const page = await browser.newPage({ ...phone, reducedMotion: 'reduce' })
  page.setDefaultTimeout(7000)
  const errors = []
  const searched = new Set()
  let imageryRequests = 0
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === appOrigin) return route.continue()
    if (url.origin === 'https://photon.komoot.io' && url.pathname === '/api/') {
      const query = url.searchParams.get('q')?.toLowerCase()
      searched.add(query)
      return route.fulfill({
        json: { type: 'FeatureCollection', features: queries.get(query) ?? [] },
        headers: { 'access-control-allow-origin': '*' },
      })
    }
    if (['basemap.nationalmap.gov', 'tiles.arcgis.com'].includes(url.hostname)) {
      imageryRequests++
      return route.fulfill({ contentType: 'image/png', body: imageryTile })
    }
    errors.push(`Unexpected request ${url.origin}${url.pathname}`)
    await route.abort()
  })

  const input = page.locator('#address')
  const options = page.getByRole('option')
  const tap = (selector) => page.locator(selector).tap()
  const details = page.locator('#details')

  try {
    await page.goto(appUrl)
    await page.locator('.spot').first().waitFor()
    const labels = await page.locator('.spot').allTextContents()
    assert.ok(labels.includes('1') && labels.includes('25'))
    assert.ok(labels.every((value) => /^(\d+|–)$/.test(value)))
    assert.equal(await page.evaluate(() => devicePixelRatio), phone.deviceScaleFactor)
    await checkLayout(page)

    await tap('#info')
    await page.locator('dialog[open]').waitFor()
    assert.match(
      await page.locator('#search-source').innerText(),
      /Photon/,
      'Start Vite with VITE_SEARCH_PROVIDER=photon',
    )
    await checkLayout(page, ['dialog'], ['dialog button'])
    await tap('dialog button')

    await input.tap()
    await input.fill('123 Seattle, WA')
    await page.getByText('No matching places or addresses in San Francisco.').waitFor()
    assert.equal(await options.count(), 0)

    // This point is 0.0002° south of the meter, close enough to hit the cap on every phone.
    await input.fill('Nearby')
    await options.first().getByText('Nearby venue', { exact: false }).tap()
    await details.waitFor()
    await checkResultLayout(page)
    const initial = await page.locator('.line').evaluate((el) => parseFloat(el.style.width))
    assert.ok(
      initial > 93 && initial < 96,
      'Expected automatic zoom 19, got a line of ' + initial + 'px',
    )
    await tap('#plus')
    await page.waitForFunction(
      (width) => parseFloat(document.querySelector('.line').style.width) > width * 1.9,
      initial,
    )
    await tap('#clear')
    await input.fill('Sp')
    const spin = options.first()
    await spin.getByText('SPIN San Francisco', { exact: false }).waitFor()
    assert.match(await spin.innerText(), /690 Folsom St #100, San Francisco, CA 94107/)
    assert.match(await options.nth(1).innerText(), /Spear Street/)
    await checkLayout(page, ['#search', '#matches'], ['#address', '#clear', '#option-0'])
    // Playwright does not open a native keyboard. Simulate its visual viewport change.
    const keyboard = await page.evaluate(() => {
      const viewport = window.visualViewport
      const visible = viewport.height - 310
      Object.defineProperty(viewport, 'height', { value: visible, configurable: true })
      viewport.dispatchEvent(new Event('resize'))
      const list = document.querySelector('#matches')
      const bottom = list.getBoundingClientRect().bottom
      const scrollable = list.scrollHeight > list.clientHeight
      delete viewport.height
      viewport.dispatchEvent(new Event('resize'))
      return { bottom, visible, scrollable }
    })
    assert.ok(keyboard.bottom <= keyboard.visible && keyboard.scrollable)
    await spin.tap()
    await details.waitFor()
    assert.equal(await page.locator('.spot.selected').textContent(), '1')
    assert.equal(await input.inputValue(), 'SPIN San Francisco')
    assert.equal(await page.locator('#street').innerText(), '86 Kaplan Ln')
    assert.match(await page.locator('#caption').innerText(), /0\.04 mi/)
    const directions = new URL(await page.locator('#directions').getAttribute('href'))
    assert.equal(directions.origin + directions.pathname, 'https://www.google.com/maps/dir/')
    assert.equal(directions.searchParams.get('api'), '1')
    assert.equal(directions.searchParams.get('destination'), '37.784800899,-122.398904498')
    await checkResultLayout(page)
    await tap('#metered')
    assert.equal(await page.locator('#metered').getAttribute('aria-pressed'), 'false')
    assert.match(await page.locator('#metadata').innerText(), /^Unmetered/)
    assert.equal(await page.locator('.spot.selected.free').textContent(), '35')
    assert.equal(await page.locator('#street').innerText(), 'Kaplan St, north of Clementina St')
    await tap('#metered')
    assert.equal(await page.locator('#street').innerText(), '86 Kaplan Ln')

    await Promise.all([
      page.waitForResponse((response) =>
        response.url().startsWith('https://basemap.nationalmap.gov/'),
      ),
      tap('#satellite'),
    ])
    assert.ok(imageryRequests > 0)
    assert.equal(await page.locator('#satellite').getAttribute('aria-pressed'), 'true')
    await page.locator('#map.satellite').waitFor()
    await page.locator('#imagery-status').waitFor({ state: 'hidden' })
    await tap('#streets')
    assert.equal(await page.locator('#streets').getAttribute('aria-pressed'), 'true')
    await page.locator('#map.satellite').waitFor({ state: 'detached' })

    const landscape = devices[`${name} landscape`].viewport
    await page.setViewportSize(landscape)
    await page.waitForFunction(() => matchMedia('(orientation: landscape)').matches)
    assert.equal(await input.inputValue(), 'SPIN San Francisco')
    await page.waitForFunction(
      () =>
        document.querySelector('.ol-viewport').offsetWidth > innerWidth / 2 &&
        document.querySelector('.selected').getBoundingClientRect().x > innerWidth / 2,
    )
    await checkResultLayout(page)
    await tap('#clear')
    await details.waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), '')
    await input.fill('555 cal')
    await options.first().getByText('555 California St', { exact: false }).waitFor()
    await checkLayout(page, ['#search', '#matches'], ['#address', '#clear', '#option-0'])
    await options.first().tap()
    await details.waitFor()
    assert.equal(await input.inputValue(), '555 California St')
    assert.equal(await page.locator('#street').innerText(), '213 Halleck St')
    await checkResultLayout(page)

    await page.setViewportSize(phone.viewport)
    await page.waitForFunction(() => matchMedia('(orientation: portrait)').matches)
    await checkLayout(page)
    await tap('#close')
    await details.waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), '')
    assert.deepEqual(searched, new Set(queries.keys()))
    assert.deepEqual(errors, [])
    console.log(
      `${name} · ${browser.browserType().name()} · DPR ${phone.deviceScaleFactor} · ${phone.viewport.width}×${phone.viewport.height} and ${landscape.width}×${landscape.height} passed`,
    )
  } finally {
    await page.close()
  }
}

const browsers = [
  [
    chromium,
    { executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' },
    ['Galaxy S24', 'Pixel 9'],
  ],
  [
    webkit,
    process.env.WEBKIT_PATH ? { executablePath: process.env.WEBKIT_PATH } : {},
    ['iPhone 16e', 'iPhone 17 Pro'],
  ],
]
const failures = []
for (const [engine, options, phones] of browsers) {
  let browser
  try {
    browser = await engine.launch(options)
    for (const name of phones) {
      try {
        await checkPhone(browser, name)
      } catch (error) {
        failures.push(new Error(`${name} on ${engine.name()}: ${error.message}`, { cause: error }))
      }
    }
  } catch (error) {
    failures.push(new Error(`${engine.name()}: ${error.message}`, { cause: error }))
  } finally {
    await browser?.close()
  }
}

if (failures.length) throw new AggregateError(failures, 'Mobile smoke checks failed')
