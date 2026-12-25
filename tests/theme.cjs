const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'

async function run() {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ colorScheme: 'dark', viewport: { width: 1320, height: 880 } })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /hydrat/i.test(msg.text())) errors.push(msg.text())
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const assertTheme = async (dark) => {
      await expect(page.locator('body')).toHaveCSS(
        'background-color',
        dark ? 'rgb(17, 16, 25)' : 'rgb(255, 255, 255)',
      )
      await expect(button(dark ? 'Switch to light mode' : 'Switch to dark mode')).toBeVisible()
    }
    const shot = async (name) => {
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/' + name + '.png', fullPage: true })
    }
    await page.goto(origin, { waitUntil: 'networkidle' })
    const preference = page.getByLabel('Theme', { exact: true })
    await expect(preference).toHaveValue('system')
    await assertTheme(true)
    await shot('dark-desktop')
    await button('Switch to light mode').click()
    await assertTheme(false)
    await page.reload({ waitUntil: 'networkidle' })
    await assertTheme(false)
    await expect(preference).toHaveValue('light')
    await button('Switch to dark mode').click()
    await page.emulateMedia({ colorScheme: 'light' })
    await assertTheme(true)
    await page.locator('nav [href="/browse"]').click()
    await expect(page.locator('main h1')).toHaveText('Sheet Music')
    await assertTheme(true)
    await button('Für Elise').click()
    await expect(page.locator('dialog')).toHaveCSS('background-color', 'rgb(28, 26, 41)')
    await expect(page.locator('.preview img')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await button('Close window').click()
    await page.locator('.logo').click()
    await page.waitForURL(new URL('/', origin).toString())
    await preference.selectOption('system')
    await assertTheme(false)
    await page.emulateMedia({ colorScheme: 'dark' })
    await assertTheme(true)
    for (const width of [
      1440, 1320, 1301, 1280, 1151, 986, 901, 781, 780, 651, 650, 430, 412, 390, 386, 375, 350, 320,
    ]) {
      await page.setViewportSize({ width, height: 844 })
      const overflow = await page.evaluate(() =>
        Math.max(
          document.documentElement.scrollWidth - innerWidth,
          document.querySelector('.tools').getBoundingClientRect().right -
            document.querySelector('.top').getBoundingClientRect().right,
        ),
      )
      assert(overflow < 1, 'Header overflow at ' + width + 'px')
      const upload = await button('Upload audio').boundingBox()
      assert(upload.width >= 200 && upload.height >= 50, 'Large upload button at ' + width + 'px')
      if (width === 390) await shot('dark-mobile')
    }
    await button('Upload audio').click()
    await expect(page.getByRole('heading', { name: 'Sign in to transcribe' })).toBeVisible()
    await expect(page.locator('dialog')).toHaveCSS('background-color', 'rgb(28, 26, 41)')
    await button('Close window').click()
    await button('Switch to light mode').click()
    await assertTheme(false)
    await page.reload({ waitUntil: 'networkidle' })
    await assertTheme(false)
    assert.deepEqual(errors, [])
    console.log('Theme switching, persistence, system preference, mobile widths and dialog colors passed')
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
