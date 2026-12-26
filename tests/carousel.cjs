// Run with node tests/carousel.cjs against the local site.
const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 960 }, hasTouch: true })
    const errors = []
    const likes = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/likes') likes.push(request.url())
    })
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(process.env.TEST_ORIGIN || 'http://localhost:3000', { waitUntil: 'networkidle' })
    const row = page.locator('#popular-track')
    const cards = row.locator('article')
    const dots = page.locator('.popular-dots button')
    const next = page.getByRole('button', { name: 'Next pieces' })
    const previous = page.getByRole('button', { name: 'Previous pieces' })
    const count = await cards.count()

    // Wait for the actual snap, not just a dot change halfway through an animation.
    async function at(index, visible) {
      await expect(dots).toHaveCount(count - visible + 1)
      await expect(dots.nth(index)).toHaveAttribute('aria-current', 'true')
      await expect(row.locator('article:not([inert])')).toHaveCount(visible)
      await expect
        .poll(() =>
          row.evaluate(
            (el, i) =>
              Math.abs(el.children[i].getBoundingClientRect().left - el.getBoundingClientRect().left),
            index,
          ),
        )
        .toBeLessThan(1)
    }
    await at(0, 4)
    await expect(cards.locator('.like-count, .lucide-heart')).toHaveCount(0)
    assert.deepEqual(likes, [])
    await next.dblclick()
    await at(2, 4)
    await previous.click()
    await at(1, 4)
    await dots.last().click()
    await at(count - 4, 4)
    await next.click()
    await at(0, 4)
    await previous.click()
    await at(count - 4, 4)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await row.focus()
    await page.keyboard.press('Home')
    await at(0, 4)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await at(2, 4)
    await page.keyboard.press('ArrowLeft')
    await at(1, 4)
    await page.keyboard.press('End')
    await at(count - 4, 4)
    await page.keyboard.press('Tab')
    await expect(cards.nth(count - 4).locator(':focus')).toHaveCount(1)

    // A short drag should advance, without opening or downloading the card.
    await row.press('Home')
    await at(0, 4)
    await row.scrollIntoViewIfNeeded()
    const cover = await cards.nth(1).locator('.cover').boundingBox()
    await page.mouse.move(cover.x + cover.width / 2, cover.y + cover.height / 2)
    await page.mouse.down()
    await page.mouse.move(cover.x + cover.width / 6, cover.y + cover.height / 2, { steps: 8 })
    await page.mouse.up()
    await at(1, 4)
    await expect(page.locator('dialog')).toHaveCount(0)
    await expect(cards.nth(1).locator('.card-title a')).toHaveAttribute('href', '/scores/fur-elise')
    await expect(page.locator('main h1')).toBeVisible()

    await page.setViewportSize({ width: 860, height: 900 })
    await at(1, 3)
    await dots.last().click()
    await at(count - 3, 3)
    await page.setViewportSize({ width: 320, height: 720 })
    await at(count - 2, 2)
    const link = page.locator('.popular > a')
    assert((await link.boundingBox()).height < 25, 'View all must fit on one line')
    const center = ({ x, width }) => x + width / 2
    const hero = await page.locator('.hero').boundingBox()
    const book = await page.locator('.folio').boundingBox()
    assert(book.width < hero.width && Math.abs(center(book) - center(hero)) < 1, 'Center both pages on mobile')
    assert(book.y + book.height > hero.y + hero.height, 'The binding must extend below the visible notes')
    const offset = center(await row.boundingBox()) - center(await page.locator('.popular-dots').boundingBox())
    assert(Math.abs(offset) < 1, 'Dots centered between arrows')
    await next.tap()
    await at(0, 2)

    // Real touch events exercise native kinetic scrolling and CSS scroll snapping.
    const touch = await page.context().newCDPSession(page)
    const box = await row.boundingBox()
    const swipe = (type, x) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x ? [{ x: box.x + x, y: box.y + 60 }] : [],
      })
    await swipe('touchStart', 245)
    for (let x = 225; x >= 65; x -= 20) await swipe('touchMove', x)
    await swipe('touchEnd')
    await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100)
    await expect(dots.first()).toHaveAttribute('aria-current', 'false')
    await expect(page.locator('dialog')).toHaveCount(0)
    await row.press('Home')
    await at(0, 2)
    await cards.nth(1).locator('.card-title a').tap()
    await expect(page).toHaveURL(/\/scores\/fur-elise$/)
    await expect(page.locator('main h1')).toHaveText('Für Elise')
    await page.goBack()
    await link.tap()
    await expect(page).toHaveURL(/\/browse$/)
    await expect(page.locator('main article')).toHaveCount(count)
    assert.deepEqual(errors, [])
    console.log('Carousel passed desktop, keyboard, drag, resize, touch and browse checks')
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
