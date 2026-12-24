const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const origin = new URL(process.env.TEST_ORIGIN || 'http://localhost:3000').origin

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1320, height: 880 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const routes = [
      ['/', '#home', 'Turn audio into'],
      ['/browse', '#browse', 'Sheet Music'],
      ['/favorites', '#favorites', 'Favorites'],
      ['/library', '#library', 'My Library'],
    ]
    for (const [path, hash, heading] of routes) {
      await page.goto(origin + path)
      await expect(page.locator('main h1')).toContainText(heading)
      await expect(page.locator('a[href^="#"]')).toHaveCount(0)
      await page.goto(origin + '/?ref=old' + hash)
      await expect(page).toHaveURL(origin + path + '?ref=old')
      await expect(page.locator('main h1')).toContainText(heading)
    }
    await page.goto(origin + '/?login=1#library')
    await expect(page).toHaveURL(origin + '/library')
    await expect(page.locator('dialog')).toBeVisible()
    await page.getByRole('button', { name: 'Close window' }).click()

    // A shared header DOM node verifies navigation stays inside the App Router.
    const header = await page.locator('header').elementHandle()
    await page.locator('.logo').click()
    await expect(page).toHaveURL(origin + '/')
    await page.locator('nav a[href="/browse"]').click()
    await expect(page).toHaveURL(origin + '/browse')
    await page.locator('header a[aria-label="Favorites"]').click()
    await expect(page).toHaveURL(origin + '/favorites')
    await page.goBack()
    await expect(page).toHaveURL(origin + '/browse')
    await expect(page.locator('main h1')).toHaveText('Sheet Music')
    await page.goForward()
    await expect(page).toHaveURL(origin + '/favorites')
    await expect(page.locator('main h1')).toHaveText('Favorites')
    assert(await header.evaluate((node) => node.isConnected))

    const year = await browser.newPage({ timezoneId: 'America/Los_Angeles' })
    year.on('pageerror', (error) => errors.push(error.message))
    await year.clock.install({ time: new Date('2026-12-31T23:59:30-08:00') })
    await year.goto(origin)
    const copyright = year.locator('footer span')
    await expect(copyright).toHaveText('© 2026 MaiPiano.com')
    await year.clock.fastForward(31000)
    await expect(copyright).toHaveText('© 2027 MaiPiano.com')
    assert.deepEqual(errors, [])
    console.log('Direct routes, legacy bookmarks, history, shared layout and local year rollover passed')
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
