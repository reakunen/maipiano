// Run against the local site. This only accesses the public catalog.
const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'

async function run() {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    const button = (name) => page.getByRole('button', { name, exact: true })
    const go = (slug) => page.goto(origin + '/scores/' + slug, { waitUntil: 'networkidle' })
    const roll = page.getByRole('img', { name: /Falling piano notes/ })
    const frame = () => roll.evaluate((canvas) => canvas.toDataURL())
    const slider = page.getByRole('slider', { name: 'Preview position' })
    const time = async () => Number(await slider.inputValue())
    const score = page.getByLabel('Sheet music', { exact: true })
    const requests = []
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (url.pathname.startsWith('/api/scores/')) requests.push(url.pathname + url.search)
    })
    await go('fur-elise')
    await button('Piano roll').click()
    await expect(roll).toBeVisible()
    await expect(score).toBeHidden()
    await expect(slider).toHaveAttribute('max', '30')
    const start = await frame()
    await button('Play Für Elise').click()
    await expect(button('Pause Für Elise')).toBeVisible({ timeout: 15000 })
    await expect.poll(time).toBeGreaterThan(0.35)
    await button('Pause Für Elise').click()
    await expect(button('Play Für Elise')).toBeVisible()
    const paused = await frame()
    assert(paused !== start)
    await page.waitForTimeout(200)
    assert((await frame()) === paused, 'Falling notes must freeze on pause')
    await slider.click()
    await expect(button('Pause Für Elise')).toBeVisible()
    await button('Pause Für Elise').click()
    assert(Math.abs((await time()) - 15) < 1)
    await button('Show sheet music').click()
    await expect(score).toBeVisible()
    await expect.poll(time).toBeGreaterThan(14)
    await expect(button('Play Für Elise')).toBeEnabled()
    await expect.poll(async () => Number(await slider.getAttribute('max'))).toBeGreaterThan(120)
    await button('Piano roll').click()
    await expect(roll).toBeVisible()
    assert(Math.abs((await time()) - 15) < 1)
    await button('Recording').click()
    await expect(roll).toHaveCount(0)
    await expect(score).toBeVisible()
    assert(requests.includes('/api/scores/fur-elise?preview=1'))
    assert(!requests.includes('/api/scores/fur-elise'))
    await go('prelude-in-c-major')
    await slider.click()
    await expect(button('Pause Prelude in C Major')).toBeVisible({ timeout: 15000 })
    await button('Piano roll').click()
    await expect(roll).toBeVisible()
    assert((await time()) > 60)
    await button('Full screen').click()
    await expect.poll(async () => (await roll.boundingBox()).width).toBe(1280)
    await page.keyboard.press('Escape')
    await expect(button('Full screen')).toBeVisible()
    await button('Show sheet music').click()
    await expect(button('Pause Prelude in C Major')).toBeVisible()
    await expect(score.locator('[aria-current]')).toHaveCount(1)
    await button('Pause Prelude in C Major').click()
    for (const width of [320, 360, 375, 390, 600, 601, 850, 970, 971, 1100, 1280]) {
      await page.setViewportSize({ width, height: 780 })
      const viewer = await page.getByLabel('Score viewer', { exact: true }).boundingBox()
      const play = await button('Play Prelude in C Major').boundingBox()
      const zoom = await button('Zoom in').boundingBox()
      const full = await button('Full screen').boundingBox()
      const recording = await button('Recording').boundingBox()
      for (const control of [play, zoom, full, recording]) {
        assert(
          control.x >= viewer.x && control.x + control.width <= viewer.x + viewer.width,
          'Clipped control at ' + width,
        )
      }
      if (width <= 600) {
        assert(zoom.y >= play.y + play.height, 'Playback and zoom should have separate rows')
        for (const control of [play, zoom, full]) {
          assert(control.width >= 40 && control.height >= 40, 'Small tap target at ' + width)
        }
        assert(viewer.x + viewer.width - full.x - full.width <= 12, 'Misaligned toolbar at ' + width)
      }
      await button('Piano roll').click()
      await expect(roll).toBeVisible()
      const rect = await roll.boundingBox()
      assert(rect.x >= 0 && rect.x + rect.width <= width && rect.height > 120)
      await button('Show sheet music').click()
    }
    assert.deepEqual(errors, [])
    console.log(
      'Piano roll playback, pause, seeking, access, source switching, full screen and resizing passed',
    )
  } finally {
    await browser.close()
  }
}
run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
