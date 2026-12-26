import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
const url = process.env.APP_URL || 'http://localhost:5173'
const errors = []
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 850 },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(url).origin)
        errors.push(request.url())
    })
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url())
    })
    await page.goto(url)
    const input = page.locator('#address')
    const press = async (selector) => (mobile ? page.tap(selector) : page.click(selector))
    await page.waitForSelector('.spot')
    await press('#info')
    await press('dialog button')
    await input.fill('123 Seattle, WA')
    await page.getByText('No matching places or addresses in San Francisco.').waitFor()
    await input.fill('Sp')
    const first = page.locator('[role=option]').first()
    await first.getByText('690 Folsom St #100, San Francisco, CA 94107').waitFor()
    assert.match(await first.textContent(), /^SPIN San Francisco/)
    if (mobile) await first.tap()
    else await input.press('Enter')
    await page.waitForSelector('.pin:visible')
    assert.equal(await input.inputValue(), 'SPIN San Francisco')
    assert.equal(await page.textContent('#street'), '86 Kaplan Ln')
    assert.equal(await page.textContent('.distance'), '0.04 mi')
    await press('#clear')
    await input.fill('555 cal')
    await page.getByText('555 California St', { exact: false }).first().waitFor()
    if (mobile) await press('[role=option]')
    else {
      await input.press('ArrowDown')
      await input.press('Enter')
    }
    await page.waitForSelector('.pin:visible')
    assert.equal(await input.inputValue(), '555 California St')
    assert.equal(await page.textContent('#street'), '213 Halleck St')
    assert.equal(await page.textContent('.distance'), '0.13 mi')
    await press('#metered')
    assert.match(await page.textContent('#metadata'), /^Unmetered/)
    await press('#clear')
    await page.waitForSelector('.spot.free')
    assert.equal(await page.locator('.spot:not(.free)').count(), 0)
    await press('#metered')
    await press('#plus')
    await page.waitForTimeout(400)
    await press('#minus')
    await page.waitForTimeout(400)
    await press('#reset')
    await page.waitForTimeout(400)
    const spot = await page.evaluate(() =>
      [...document.querySelectorAll('.spot')].findIndex((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return document.elementFromPoint(x + width / 2, y + height / 2) === el
      }),
    )
    await page.locator('.spot').nth(spot).click()
    await page.waitForSelector('#details:visible')
    await press('#close')
    await page.waitForSelector('#details', { state: 'hidden' })
    await page.close()
    console.log(mobile ? 'Mobile passed' : 'Desktop passed')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
