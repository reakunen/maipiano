// Run with npm run test:flows against the local demo.
const { chromium, expect } = require('@playwright/test')
const fs = require('node:fs/promises')
const assert = require('node:assert/strict')
const url = process.env.TEST_ORIGIN || 'http://127.0.0.1:3000'
const evidence = process.env.TEST_SCREENSHOTS

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 1320, height: 880 },
    })
    page.setDefaultTimeout(20000)
    const errors = []
    page.on('pageerror', (error) => {
      console.error(error)
      errors.push(error.message)
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const shot = async (name) => {
      if (evidence) {
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((a) => a.animationName === 'fade-in')
              .map((a) => a.finished),
          ),
        )
        await page.screenshot({ path: evidence + '/' + name + '.png' })
      }
    }
    const close = () => button('Close window').click()
    const preview = () => page.locator('dialog .preview img').waitFor()
    async function file(format) {
      const [d] = await Promise.all([
        page.waitForEvent('download', { timeout: 60000 }),
        button(format).click(),
      ])
      const data = await fs.readFile(await d.path())
      assert(data.length > 300)
      assert(d.suggestedFilename().endsWith('.' + format.toLowerCase()))
      if (format === 'PDF') assert.equal(data.toString('ascii', 0, 4), '%PDF')
      if (format === 'MusicXML') assert(data.includes('<score-partwise'))
      if (format === 'MP3') assert.equal(data[0], 255)
      console.log('OK', d.suggestedFilename(), data.length)
      return data
    }
    await page.goto(url, { waitUntil: 'networkidle' })
    const state = await page.request.get(url + '/api/store')
    assert.equal((await state.json()).mode, 'demo', 'Use a local demo, never a real payment account.')
    assert.equal((await page.request.get(url + '/api/scores/clair-de-lune')).status(), 403)
    for (const [piece, slug] of [
      ['Clair de Lune', 'clair-de-lune'],
      ['Für Elise', 'fur-elise'],
    ]) {
      const [pdf] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: 'Download free PDF of ' + piece }).click(),
      ])
      assert.equal(pdf.suggestedFilename(), slug + '-letter.pdf')
      assert.deepEqual(
        await fs.readFile(await pdf.path()),
        await fs.readFile('public/sheet-music/' + slug + '-letter.pdf'),
      )
      await button(piece).click()
      const image = page.locator('dialog .preview img')
      await expect(image).toHaveAttribute('src', '/sheet-music/' + slug + '.webp')
      await expect(image).not.toHaveJSProperty('naturalWidth', 0)
      await expect(page.getByRole('link', { name: 'Download free PDF · US Letter' })).toHaveAttribute(
        'href',
        '/sheet-music/' + slug + '-letter.pdf',
      )
      await close()
      assert.equal((await page.request.get(url + '/api/scores/' + slug + '?format=pdf')).status(), 403)
    }
    await button('Save to favorites: Clair de Lune').click()
    await button('Play Clair de Lune').click()
    await expect(page.locator('.player')).toContainText('Clair de Lune')
    await page.locator('.player [aria-label="Pause Clair de Lune"]').waitFor()
    await button('Close player').click()
    await button('Clair de Lune').click()
    await preview()
    await shot('purchase')
    await page.locator('dialog button.primary').click()
    await page.locator('.downloads').waitFor()
    await file('PDF')
    await file('MusicXML')
    await close()
    await page.locator('header a[aria-label=Favorites]').click()
    await expect(page.locator('article')).toHaveCount(1)
    await page.getByPlaceholder('Search sheet music').fill('Bach')
    await button('Prelude in C Major').click()
    await preview()
    const mp3 = await file('MP3')
    await close()
    await page.getByRole('link', { name: 'Home', exact: true }).click()
    await button('Upload audio').click()
    await shot('upload')
    const upload = page.locator('input[type=file]')
    await upload.setInputFiles({
      name: 'Broken.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from('invalid'),
    })
    await expect(button('Create sheet music')).toBeDisabled()
    await page.getByRole('radio', { name: 'Advanced' }).check()
    await button('Create sheet music').click()
    await expect(page.locator('dialog [role=alert]')).toContainText('could not be decoded')
    // A longer clip exercises paging before and after a notation edit.
    await upload.setInputFiles({
      name: 'Bach excerpt 前奏曲.mp3',
      mimeType: 'audio/mpeg',
      buffer: mp3.subarray(0, 1280000),
    })
    await expect(button('Create sheet music')).toBeDisabled()
    await page.getByRole('radio', { name: 'Advanced' }).check()
    await button('Create sheet music').click()
    await page.locator('dialog .preview img').waitFor({ timeout: 90000 })
    await expect(button('Previous page')).toBeDisabled()
    await button('Next page').click()
    await expect(page.locator('.preview img')).toHaveAttribute('alt', /page 2$/)
    await button('Previous page').click()
    await expect(page.locator('.preview img')).toHaveAttribute('alt', /page 1$/)
    await button('Adjust score').click()
    await page.getByLabel('Quarter notes per minute').selectOption({ index: 0 })
    await page.getByLabel('Time signature').selectOption('3/4')
    await button('Save changes').click()
    await expect(page.locator('.info')).toContainText('3/4')
    await preview()
    await shot('result')
    assert((await file('MusicXML')).includes('Bach excerpt 前奏曲'))
    assert((await file('PDF')).includes('/Subtype /Image'), 'Unicode title embedded in the PDF')
    await file('MP3')
    await close()
    await page.reload({ waitUntil: 'networkidle' })
    await page.locator('header .library').click()
    await expect(page.locator('main')).toContainText('Bach excerpt')
    await expect(page.locator('main')).toContainText('Clair de Lune')
    await shot('library')
    await page.locator('.record').click()
    await button('Delete transcription').click()
    await button('Delete').click()
    await expect(page.locator('main')).not.toContainText('Bach excerpt')
    await page.setViewportSize({ width: 390, height: 844 })
    await button('Upload audio').click()
    await button('Add a Spotify or YouTube reference').click()
    const reference = page.getByLabel('Reference link')
    await reference.fill('https://open.spotify.com/track/example')
    await expect(button('Create sheet music')).toBeDisabled()
    await reference.fill('https://youtu.be/example')
    await button('Try a 30-second sample of Für Elise').click()
    await expect(page.locator('.sample-credit')).toContainText('3/8')
    await page.getByRole('radio', { name: 'Beginner' }).check()
    await shot('levels')
    await button('Create sheet music').click()
    await page.locator('dialog .preview img').waitFor({ timeout: 90000 })
    await expect(page.locator('.summary')).toContainText('72 BPM')
    await expect(page.locator('.info')).toContainText('3/8')
    await button('Zoom in').click()
    assert(await page.locator('.zoomed').evaluate((el) => el.scrollWidth > el.clientWidth * 1.9))
    await button('Fit width').click()
    await expect(page.locator('a.source')).toHaveAttribute('href', 'https://youtu.be/example')
    await expect(page.locator('.summary')).toContainText('Beginner')
    const sample = await file('PDF')
    if (evidence) await fs.writeFile(evidence + '/beginner.pdf', sample)
    assert.equal(
      sample.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,
      Number((await page.locator('.reader-tools small').textContent()).split(' of ')[1]),
    )
    const counts = []
    for (const level of ['Intermediate', 'Advanced', 'Beginner']) {
      await button('Adjust score').click()
      await page.getByLabel('Playing level').selectOption(level)
      await button('Save changes').click()
      await preview()
      await expect(page.locator('.summary')).toContainText(level)
      counts.push(Number((await page.locator('.summary p').textContent()).match(/(\d+) notes/)[1]))
    }
    assert(counts[1] >= counts[0] && counts[0] > counts[2])
    await close()
    await button('Toggle menu').click()
    await page.locator('nav').getByText('Sheet Music').click()
    await button('Beginner').click()
    await expect(page.locator('article')).toHaveCount(2)
    await shot('mobile')
    await button('Gymnopédie No. 1').click()
    await preview()
    await shot('mobile-detail')
    await close()
    await button('Toggle search').click()
    await page.getByPlaceholder('Search sheet music').fill('fur elise')
    await expect(page.locator('article')).toHaveCount(1)
    assert.deepEqual(errors, [])
    console.log('Browser flow passed')
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
