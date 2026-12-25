const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const origin = new URL(process.env.TEST_ORIGIN || 'http://localhost:3000').origin

async function verifyLinkPreviews(browser) {
  const site = 'https://www.maipiano.com'
  for (const [userAgent, path, title] of [
    ['Discordbot/2.0', '/', 'MaiPiano'],
    ['Applebot/0.1', '/scores/fur-elise', 'Für Elise'],
  ]) {
    const page = await browser.newPage({ userAgent, javaScriptEnabled: false })
    await page.goto(origin + path)
    const tag = (name) => page.locator(`head meta[property="${name}"], head meta[name="${name}"]`).getAttribute('content')
    assert((await tag('og:title')).includes(title))
    assert.equal(new URL(await tag('og:url')).href, site + path)
    const image = new URL(await tag('og:image'))
    assert.equal(image.origin, site)
    assert.equal(await tag('twitter:card'), 'summary_large_image')
    assert.equal(await tag('twitter:image'), image.href)
    const response = await page.request.get(origin + image.pathname)
    assert.equal(response.status(), 200)
    assert.equal(response.headers()['content-type'], 'image/jpeg')
    const { width, height } = await sharp(await response.body()).metadata()
    assert.equal(width, Number(await tag('og:image:width')))
    assert.equal(height, Number(await tag('og:image:height')))
    await page.close()
  }
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await verifyLinkPreviews(browser)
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
    await page.goto(origin + '/library?upload=1')
    await expect(page.getByRole('heading', { name: 'Sign in to transcribe' })).toBeVisible()
    await expect(page.locator('dialog input[type=file]')).toHaveCount(0)
    await expect(page).toHaveURL(origin + '/library')
    await page.getByRole('button', { name: 'Close window' }).click()

    // A shared header DOM node verifies navigation stays inside the App Router.
    const header = await page.locator('header').elementHandle()
    await page.locator('.logo').click()
    await expect(page).toHaveURL(origin + '/')
    await page.locator('nav a[href="/browse"]').click()
    await expect(page).toHaveURL(origin + '/browse')
    await expect(page.locator('header [href="/favorites"]')).toHaveCount(0)
    await page.locator('header .library').click()
    await expect(page).toHaveURL(origin + '/library')
    await page.goBack()
    await expect(page).toHaveURL(origin + '/browse')
    await expect(page.locator('main h1')).toHaveText('Sheet Music')
    await page.goForward()
    await expect(page).toHaveURL(origin + '/library')
    await expect(page.locator('main h1')).toHaveText('My Library')
    assert(await header.evaluate((node) => node.isConnected))

    await page.locator('.logo').click()
    const search = page.getByPlaceholder('Search sheet music')
    const recent = page.getByRole('region', { name: 'Recent searches' })
    const terms = recent.locator('.recent-term')
    const submit = async (text) => {
      await search.fill(text)
      await search.press('Enter')
      await expect(page).toHaveURL(origin + '/browse?text=' + encodeURIComponent(text))
      await expect(page.locator('.search-summary')).toContainText(text)
      await expect(recent).toHaveCount(0)
    }
    await search.fill('Chop')
    await expect(page.locator('.hero')).toBeVisible()
    await expect(recent).toHaveCount(0)
    await expect(page).toHaveURL(origin + '/')
    await submit('Chopin')
    await expect(page.locator('article')).toHaveCount(2)
    await expect(page.locator('nav .active')).toHaveText('Sheet Music')
    await submit('Beethoven Fur Elise')
    await expect(page.locator('article')).toHaveCount(1)
    await expect(page.locator('article')).toContainText('Für Elise')
    await page.goBack()
    await expect(search).toHaveValue('Chopin')
    await page.goForward()
    await expect(search).toHaveValue('Beethoven Fur Elise')
    assert(await header.evaluate((node) => node.isConnected))
    await page.reload({ waitUntil: 'networkidle' })
    await expect(search).toHaveValue('Beethoven Fur Elise')
    await search.focus()
    await expect(terms).toHaveText(['Beethoven Fur Elise', 'Chopin'])
    await search.press('ArrowDown')
    await expect(terms.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(origin + '/browse?text=Chopin')
    await search.focus()
    await expect(terms).toHaveText(['Chopin', 'Beethoven Fur Elise'])
    await recent.getByRole('button', { name: 'Remove recent search Chopin' }).click()
    await expect(terms).toHaveText(['Beethoven Fur Elise'])
    await terms.first().click()
    await expect(page.locator('article')).toHaveCount(1)
    await submit('claire de lune')
    await expect(page.locator('article')).toHaveCount(1)
    await expect(page.locator('article')).toContainText('Clair de Lune')
    for (const text of ['bach', 'Joplin', 'satie', 'Debussy', 'runaway kanye west', 'sAtIe'])
      await submit(text)
    await search.focus()
    await expect(terms).toHaveText(['sAtIe', 'runaway kanye west', 'Debussy', 'Joplin', 'bach'])
    await terms.nth(1).click()
    await expect(page).toHaveURL(origin + '/browse?text=runaway%20kanye%20west')
    await expect(page.locator('.empty')).toContainText('No matching pieces')
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect(page).toHaveURL(origin + '/browse')
    await expect(page.locator('article')).toHaveCount(8)
    await search.focus()
    await recent.getByRole('button', { name: 'Clear all' }).click()
    await page.reload({ waitUntil: 'networkidle' })
    await search.focus()
    await expect(recent).toHaveCount(0)
    await page.goto(origin + '/browse?text=clair%20de%20lune', { waitUntil: 'networkidle' })
    await expect(page.locator('article')).toHaveCount(1)
    await expect(page.locator('article')).toContainText('Clair de Lune')
    await search.focus()
    await expect(recent).toHaveCount(0)
    console.log('Search submission, navigation, deep links, recent history and clearing passed')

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
