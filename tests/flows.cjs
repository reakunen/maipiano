// Run with npm run test:flows against the local demo.
const { chromium, expect } = require('@playwright/test')
const fs = require('node:fs/promises')
const assert = require('node:assert/strict')
const { verifyConverterHandoff } = require('./converter.cjs')
const url = process.env.TEST_ORIGIN || 'http://127.0.0.1:3000'
const evidence = process.env.TEST_SCREENSHOTS

function controls(page) {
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
  async function file(format) {
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), button(format).click()])
    const data = await fs.readFile(await d.path())
    assert(data.length > 300)
    assert(d.suggestedFilename().endsWith('.' + format.toLowerCase()))
    if (format === 'PDF') assert.equal(data.toString('ascii', 0, 4), '%PDF')
    if (format === 'MusicXML') assert(data.includes('<score-partwise'))
    if (format === 'MP3') assert.equal(data[0], 255)
    console.log('OK', d.suggestedFilename(), data.length)
    return data
  }

  return { button, close, shot, file }
}

async function verifyTrimmer(page) {
  const { button, shot } = controls(page)
  const upload = page.locator('input[type=file]')
  await upload.setInputFiles('public/previews/fur-elise.mp3')
  const slider = (name) => page.getByRole('slider', { name })
  const start = slider('Trim start')
  const end = slider('Trim end')
  const seek = slider('Seek recording')
  await expect(start).toBeVisible()
  await expect(page.locator('main audio[controls]')).toHaveCount(0)
  const track = await seek.boundingBox()
  async function checkTrimAlignment() {
    for (const control of [page.getByText('Drag the handles to trim.', { exact: false }), button('Reset')]) {
      const box = await control.boundingBox()
      const offset = box.x + box.width / 2 - (track.x + track.width / 2)
      assert(Math.abs(offset) < 1, 'Trim instructions and Reset should stay centered on the waveform')
    }
  }
  await checkTrimAlignment()
  for (const [handle, fraction] of [
    [start, 0.2],
    [end, -0.3],
  ]) {
    const rect = await handle.boundingBox()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + fraction * track.width, y, { steps: 8 })
    await checkTrimAlignment()
    await page.mouse.up()
  }
  await expect(start).toHaveAttribute('aria-valuetext', '0:06.0')
  await expect(end).toHaveAttribute('aria-valuetext', '0:21.0')
  await button('Play selection').click()
  await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThan(6.1)
  await seek.press('Space')
  await expect(button('Play selection')).toBeVisible()
  await seek.click({ position: { x: track.width * 0.5, y: 20 } })
  assert(Math.abs(Number(await seek.inputValue()) - 15) < 0.2)
  await shot('trim')
  await end.press('Home')
  await end.press('ArrowRight')
  await button('Play selection').click()
  await expect.poll(async () => Number(await seek.inputValue())).toBeCloseTo(6.2)
  await expect(button('Play selection')).toBeVisible()
  await button('Reset').click()
  await expect(start).toHaveAttribute('aria-valuenow', '0')
  await expect(button('Reset')).toBeDisabled()
  await start.press('Shift+ArrowRight')
  await upload.setInputFiles('public/previews/prelude-in-c-major.mp3')
  await expect(start).toHaveAttribute('aria-valuenow', '0')
  await expect(button('Reset')).toBeDisabled()
}

// Reuse the signed-in account fixture and its local checkout callback.
exports.verifyTranscription = async function verifyTranscription(page, mp3, payIfNeeded) {
  const { button, shot, file } = controls(page)
  const pages = page.getByRole('region', { name: 'Score viewer' }).locator('img')
  const details = page.locator('aside[aria-label="Score details"]')
  async function expectReader() {
    await expect(page).toHaveURL(/\/library\/[^/?]+$/, { timeout: 90000 })
    await expect(page.locator('dialog')).toHaveCount(0)
    await expect(pages.first()).toBeVisible({ timeout: 15000 })
    await expect(details).toContainText('Saved')
    await expect(details).toContainText('Transcribed in your browser')
    await expect(button('Adjust score')).toHaveCount(0)
  }
  const viewport = page.viewportSize()
  try {
    await page.setViewportSize({ width: 1320, height: 880 })
    await page.locator('.logo').click()
    await verifyConverterHandoff(page)
    await page.getByRole('link', { name: 'Upload audio', exact: true }).click()
    await shot('upload')
    const upload = page.locator('input[type=file]')
    await upload.setInputFiles({
      name: 'Broken.mp3',
      mimeType: 'audio/mpeg',
      buffer: Buffer.from('invalid'),
    })
    await expect(button('Create sheet music')).toBeDisabled()
    await page.getByRole('radio', { name: 'Advanced' }).check()
    await expect(page.locator('main [role=alert]')).toContainText('could not be decoded')
    await expect(button('Create sheet music')).toBeDisabled()
    // A longer clip exercises paging in a saved score.
    await upload.setInputFiles({
      name: 'Bach excerpt 前奏曲.mp3',
      mimeType: 'audio/mpeg',
      buffer: mp3.subarray(0, 1280000),
    })
    await expect(button('Create sheet music')).toBeDisabled()
    await page.getByRole('radio', { name: 'Advanced' }).check()
    await page.getByRole('radio', { name: 'I’m not sure' }).check()
    await button('Create sheet music').click()
    await payIfNeeded()
    await expectReader()
    await expect(pages.nth(1)).toHaveAttribute('alt', /page 2 of /)
    await pages.nth(1).scrollIntoViewIfNeeded()
    await expect(pages.nth(1)).toBeInViewport()
    await pages.first().scrollIntoViewIfNeeded()
    await expect(pages.first()).toBeInViewport()
    await shot('result')
    assert((await file('MusicXML')).includes('Bach excerpt 前奏曲'))
    assert((await file('PDF')).includes('/Subtype /Image'), 'Unicode title embedded in the PDF')
    await file('MP3')
    await details.getByRole('link', { name: 'My Library' }).click()
    const recording = page.locator('.record').filter({ hasText: 'Bach excerpt 前奏曲' })
    await expect(recording).toBeVisible()
    await shot('library')
    await recording.click()
    await button('Delete transcription').click()
    await button('Delete').click()
    await expect(page.locator('dialog')).toHaveCount(0)
    await expect(recording).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('link', { name: 'Upload audio', exact: true }).click()
    await button('Add Spotify or YouTube link').click()
    const reference = page.getByRole('textbox', { name: 'Reference link', exact: true })
    await reference.fill('https://open.spotify.com/track/example')
    await expect(button('Create sheet music')).toBeDisabled()
    await reference.fill('https://youtu.be/example')
    await button('Try a 30-second sample of Für Elise').click()
    await expect(page.locator('.sample-credit')).toContainText('3/8')
    await expect(page.getByRole('radio', { name: 'One instrument' })).toBeChecked()
    await page.getByRole('radio', { name: 'Beginner' }).check()
    await shot('levels')
    await button('Create sheet music').click()
    await payIfNeeded()
    await expectReader()
    await expect(details).toContainText('72 BPM')
    await expect(details).toContainText('3/8')
    await button('Zoom in').click()
    await expect(button('Reset zoom')).toHaveText('125%')
    await button('Reset zoom').click()
    await expect(button('Reset zoom')).toHaveText('100%')
    await expect(page.locator('a.source')).toHaveAttribute('href', 'https://youtu.be/example')
    await expect(details).toContainText('Beginner')
    await shot('result-mobile')
    const sample = await file('PDF')
    if (evidence) await fs.writeFile(evidence + '/beginner.pdf', sample)
    assert.equal(sample.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, await pages.count())
    await expect(button('Adjust score')).toHaveCount(0)
    await button('Delete transcription').click()
    await button('Delete').click()
    await expect(page.locator('dialog')).toHaveCount(0)

    if (new URL(page.url()).pathname !== '/library')
      await page.goto(new URL('/library', page.url()).toString(), { waitUntil: 'networkidle' })
  } finally {
    if (viewport) await page.setViewportSize(viewport)
  }
}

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
    const { button, close, shot, file } = controls(page)
    await page.goto(url, { waitUntil: 'networkidle' })
    const state = await page.request.get(url + '/api/store')
    assert.equal((await state.json()).mode, 'demo', 'Use a local demo, never a real payment account.')
    assert.equal((await page.request.get(url + '/api/scores/clair-de-lune')).status(), 403)
    await expect(page.locator('.cover-controls a[download]')).toHaveCount(0)
    for (const [piece, slug] of [
      ['Clair de Lune', 'clair-de-lune'],
      ['Für Elise', 'fur-elise'],
    ]) {
      const link = page.getByRole('link', { name: piece, exact: true })
      const image = page.locator('article').filter({ has: link }).locator('.cover img')
      await expect(image).toHaveAttribute('src', '/sheet-music/' + slug + '.webp')
      await expect(image).not.toHaveJSProperty('naturalWidth', 0)
      await link.click()
      await expect(page).toHaveURL(url + '/scores/' + slug)
      await expect(page.locator('main canvas').first()).toBeVisible({ timeout: 15000 })
      await expect(page.getByRole('link', { name: 'Download free A4 PDF' })).toBeVisible()
      const timeline = page.getByRole('slider', { name: 'Preview position' })
      if (slug === 'clair-de-lune') {
        await expect(timeline).toBeEnabled()
        const track = await timeline.boundingBox()
        const jump = async (fraction) => {
          await timeline.click({ position: { x: track.width * fraction, y: track.height / 2 } })
          await expect(button('Pause Clair de Lune')).toBeVisible()
          const start = Number(await timeline.inputValue())
          assert(Math.abs(start - 323 * fraction) < 5)
          await expect.poll(async () => Number(await timeline.inputValue())).toBeGreaterThan(start)
          await button('Pause Clair de Lune').click()
        }
        await jump(0.5)
        await jump(0.75)
        await timeline.press('ArrowLeft')
        await expect(button('Pause Clair de Lune')).toBeVisible()
        await button('Pause Clair de Lune').click()
      }
      if (slug === 'fur-elise') {
        await page.reload()
        await expect(page.locator('main canvas')).toHaveCount(3)
        const pair = button('Two pages')
        const bounds = () =>
          page
            .locator('main canvas')
            .evaluateAll((pages) => pages.map((p) => p.getBoundingClientRect().toJSON()))
        await expect(pair).toHaveAttribute('aria-pressed', 'false')
        await pair.click()
        await expect(pair).toHaveAttribute('aria-pressed', 'true')
        const [left, right, last] = await bounds()
        await expect(button('Exit full screen')).toBeVisible()
        assert(left.top > 0 && right.bottom <= page.viewportSize().height)
        assert.equal(left.top, right.top)
        assert(left.right <= right.left)
        assert(last.top > left.bottom && last.left > left.left && last.right < right.right)
        await pair.click()
        assert.equal(await page.getByLabel('Sheet music', { exact: true }).evaluate((el) => el.scrollTop), 0)
        await pair.click()
        await button('Play measure 40').click()
        await expect(button('Pause Für Elise')).toBeVisible()
        await button('Pause Für Elise').click()
        await expect(button('Play measure 40')).toHaveAttribute('aria-current', 'true')
        await page.emulateMedia({ media: 'print' })
        const printed = await bounds()
        assert(printed[1].top >= printed[0].bottom)
        await page.emulateMedia({ media: 'screen' })
        await expect(button('MIDI')).toHaveAttribute('aria-pressed', 'true')
        await button('Recording').click()
        const recording = page.waitForResponse((res) => res.url() === url + '/previews/fur-elise.mp3')
        await button('Play Für Elise').click()
        assert((await recording).ok())
        await button('Pause Für Elise').click()
        await timeline.click()
        await expect(button('Pause Für Elise')).toBeVisible()
        await expect(button('Recording')).toHaveAttribute('aria-pressed', 'true')
        assert(Math.abs(Number(await timeline.inputValue()) - 15) < 2)
        await button('Pause Für Elise').click()
        await button('Loop preview').click()
        await expect(button('Loop preview')).toHaveAttribute('aria-pressed', 'true')
        await button('Zoom in').click()
        await expect(button('Reset zoom')).toHaveText('125%')
        await button('Play measure 3').click()
        await expect(button('MIDI')).toHaveAttribute('aria-pressed', 'true')
        await expect(button('Pause Für Elise')).toBeVisible()
        await expect(button('Play measure 3')).toHaveAttribute('aria-current', 'true')
        await expect(button('Play measure 4')).toHaveAttribute('aria-current', 'true')
        await expect(page.locator('.player')).toHaveCount(0)
        await button('Play measure 91').click()
        await expect(button('Play measure 91')).toHaveAttribute('aria-current', 'true')
        await button('Pause Für Elise').click()
        assert(Number(await page.getByLabel('Preview position').inputValue()) > 110)
        await button('Exit full screen').click()
        await expect(pair).toHaveAttribute('aria-pressed', 'false')
        await expect(button('Reset zoom')).toHaveText('100%')
        await button('Full screen').click()
        await pair.click()
        await expect(pair).toHaveAttribute('aria-pressed', 'true')
        await page.keyboard.press('Escape')
        await expect(pair).toHaveAttribute('aria-pressed', 'false')
        const single = await bounds()
        assert(single[1].top > single[0].bottom)
        await expect(button('Full screen')).toBeVisible()
      }
      await page.goBack()
      await expect(page.locator('.player')).toHaveCount(0)
      assert.equal((await page.request.get(url + '/api/scores/' + slug + '?format=pdf')).status(), 200)
    }
    await expect(page.locator('.card .like-count, .card .lucide-heart')).toHaveCount(0)
    const pianoPreview = page.waitForResponse(url + '/previews/clair-de-lune.mp3')
    await button('Play Clair de Lune').click()
    assert((await pianoPreview).ok())
    await expect(page.locator('.player')).toContainText('Recording · 30-second excerpt')
    await expect(page.locator('.player')).toContainText('Clair de Lune')
    await page.locator('.player [aria-label="Pause Clair de Lune"]').waitFor()
    await button('Close player').click()
    await page.getByRole('link', { name: 'Clair de Lune', exact: true }).click()
    await expect(page.locator('main canvas').first()).toBeVisible()
    await button('Save to favorites: Clair de Lune').click()
    await expect(page.locator('dialog')).toBeVisible()
    await expect(button('Continue as guest')).toHaveCount(0)
    await close()
    await shot('purchase')
    await button('Demo checkout · $4.99').click()
    await page.locator('.downloads').waitFor()
    await file('PDF')
    await file('MusicXML')
    await page.locator('header .library').click()
    await expect(button('Sign in to My Library')).toBeVisible()
    const search = page.getByPlaceholder('Search sheet music')
    await search.fill('Bach')
    await expect(page.locator('main h1')).toHaveText('My Library')
    await search.press('Enter')
    await expect(page).toHaveURL(url + '/browse?text=Bach')
    await page.getByRole('link', { name: 'Prelude in C Major', exact: true }).click()
    await expect(page.locator('main canvas')).toHaveCount(2)
    await file('MP3')
    await expect(page.getByRole('link', { name: 'MaiPiano.com home' })).toHaveAttribute('href', '/')
    const home = page.getByRole('link', { name: 'Home', exact: true })
    await home.click()
    await expect(home).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('.hero a')).toHaveCount(1)
    await expect(page.locator('.hero .eyebrow')).toHaveCount(0)
    await expect(button('How it works')).toHaveCount(0)
    async function signInRequired(trigger) {
      await page.getByRole('link', { name: trigger, exact: true }).click()
      await expect(page).toHaveURL(url + '/transcribe')
      await button('Sign in to transcribe').click()
      await expect(page.getByRole('heading', { name: 'Sign in to transcribe' })).toBeVisible()
      await expect(page.locator('dialog input[type=file]')).toHaveCount(0)
      await expect(button('Create sheet music')).toHaveCount(0)
      await close()
    }
    await button('Play Für Elise').click()
    await expect(page.locator('.player')).toBeVisible()
    await signInRequired('Upload audio')
    await expect(page.locator('.player')).toHaveCount(0)
    await signInRequired('Transcribe')
    await verifyTrimmer(page)
    await page.locator('header .library').click()
    await page.waitForURL('**/library')
    await page.reload({ waitUntil: 'networkidle' })
    await expect(button('Sign in to My Library')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open MusicXML editor' })).toHaveCount(0)
    await shot('library')
    await page.setViewportSize({ width: 390, height: 844 })
    await button('Sign in to My Library').click()
    await expect(page.locator('dialog')).toBeVisible()
    await expect(button('Continue as guest')).toHaveCount(0)
    await close()
    await expect(page.locator('.tools .account-link')).toBeHidden()
    await button('Toggle menu').click()
    await page.locator('nav').getByRole('button', { name: 'Sign in' }).click()
    await expect(page.locator('dialog')).toBeVisible()
    await close()
    await button('Toggle menu').click()
    await page.locator('nav').getByText('Sheet Music').click()
    await button('Beginner').click()
    await expect(page.locator('article')).toHaveCount(2)
    await expect(page.locator('.cover-controls a[download]')).toHaveCount(0)
    await shot('mobile')
    await page.getByRole('link', { name: 'Gymnopédie No. 1', exact: true }).click()
    await expect(page.locator('main canvas')).toHaveCount(2)
    await expect(button('Print score')).toBeEnabled()
    await expect(button('Two pages')).toBeEnabled()
    const [pdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download free PDF' }).click(),
    ])
    assert.deepEqual(await fs.readFile(await pdf.path()), await fs.readFile('private/scores/gymnopedie.pdf'))
    assert.equal((await page.request.get(url + '/api/scores/gymnopedie')).status(), 403)
    await button('Play measure 3').click()
    await expect(button('Pause Gymnopédie No. 1')).toBeVisible()
    await expect(button('Play measure 3')).toHaveAttribute('aria-current', 'true')
    await expect(button('Play measure 11')).toHaveCount(0)
    await shot('mobile-detail')
    await page.goBack()
    await button('Toggle search').click()
    await expect(page.getByRole('region', { name: 'Recent searches' })).toContainText('Bach')
    await search.fill('fur elise')
    await expect(page.locator('article')).toHaveCount(2)
    await button('Submit search').click()
    await expect(page).toHaveURL(url + '/browse?text=fur%20elise')
    await expect(page.locator('article')).toHaveCount(1)
    assert.deepEqual(errors, [])
    console.log('Browser flow passed')
  } finally {
    await browser.close()
  }
}
if (require.main === module)
  run().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
