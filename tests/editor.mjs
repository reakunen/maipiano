import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { musicXML } from '../lib/musicxml.ts'

// Authorized 1888 Für Elise engraving from the local catalog.
const raw = JSON.parse(await readFile('private/scores/fur-elise.json', 'utf8'))
const score = {
  ...raw,
  pickup: true,
  title: 'Für Elise',
  composer: 'Ludwig van Beethoven',
  notes: raw.notes.map(([t, pitch, d, v, staff]) => ({
    start: t / 8,
    pitch,
    duration: d / 8,
    velocity: v / 127,
    staff,
  })),
}
const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'
const browser = await chromium.launch({ channel: 'chrome', timeout: 30000 })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' })
  const errors = []
  page.setDefaultTimeout(9000)
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.message)
  })
  const posted = []
  // Isolate editor behavior. The account suite exercises Firebase and private storage.
  const items = []
  const user = { id: 'a'.repeat(64), email: 'editor@example.test', name: 'Demo' }
  const accountReady = Promise.withResolvers()
  const libraryReady = Promise.withResolvers()
  let failLibrary = true
  await page.route('**/api/store', async (route) => {
    await accountReady.promise
    return route.fulfill({ json: { user, authEnabled: true, owned: [], mode: 'disabled' } })
  })
  await page.route('**/api/library*', async (route) => {
    const request = route.request()
    assert.equal(request.headers()['x-piano-user'], user.id)
    if (request.method() === 'POST') {
      const { action, item } = request.postDataJSON()
      assert.equal(action, 'import')
      items.unshift(item)
      return route.fulfill({ json: { ok: true } })
    }
    await libraryReady.promise
    if (failLibrary) return route.fulfill({ status: 503 })
    const params = new URL(request.url()).searchParams
    if (params.has('summary'))
      return route.fulfill({ json: items.find((item) => item.id === params.get('summary')) ?? null })
    assert.equal(new URL(page.url()).pathname, '/library')
    return route.fulfill({ json: { items, favorites: [], more: false } })
  })
  page.on('request', (r) => {
    if (r.method() === 'POST') posted.push(new URL(r.url()).pathname)
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const openEditor = page.getByRole('link', { name: 'Open MusicXML editor' })
  const editorPage = async (id) => {
    await expect(page).toHaveURL(origin + '/editor' + (id ? '?score=' + id : ''))
    await expect(page.getByRole('heading', { level: 1, name: 'MusicXML editor' })).toBeAttached()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  }
  const libraryLink = page.getByRole('complementary', { name: 'Score details' }).getByText('My Library')
  const shot = async (name) => {
    if (process.env.TEST_SCREENSHOTS)
      await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/' + name + '.png' })
  }
  const ready = async () => {
    await expect(page.locator('.editor-scroll')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 })
    await expect(page.locator('.chosen .notehead').first()).toBeAttached()
  }
  const file = async (format) => {
    const [download] = await Promise.all([page.waitForEvent('download'), button(format).click()])
    return readFile(await download.path())
  }
  await page.goto(origin + '/library', { waitUntil: 'domcontentloaded' })
  const loading = page.getByRole('status', { name: 'Loading your library' })
  await expect(loading).toBeVisible()
  await expect(page.locator('.collection .empty')).toHaveCount(0)
  const requested = page.waitForRequest('**/api/library*')
  accountReady.resolve()
  await requested
  await expect(loading.locator('.grid').first().locator('.cover').first()).toBeVisible()
  await expect(page.locator('.collection .empty')).toHaveCount(0)
  await shot('library-skeleton')
  libraryReady.resolve()
  await expect(button('Try again')).toBeVisible()
  await expect(loading).toHaveCount(0)
  failLibrary = false
  await button('Try again').click()
  await expect(openEditor).toHaveAttribute('href', '/editor')
  await expect(loading).toHaveCount(0)
  await openEditor.click()
  await editorPage()
  await page.goBack()
  await expect(page).toHaveURL(origin + '/library')
  await openEditor.click()
  await editorPage()
  await shot('editor-import')
  const input = page.getByLabel('Open MusicXML file')
  await input.setInputFiles({
    name: 'broken.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<other/>'),
  })
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  await input.setInputFiles({
    name: 'sample.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(musicXML({ ...score, tempos: [{ start: 6, bpm: 93 }] })),
  })
  await ready()
  await editorPage()
  await expect(button('Undo')).toBeDisabled()
  await expect(button('Redo')).toBeDisabled()
  await shot('editor')
  await expect(page.locator('output')).toHaveText('E5')
  await button('Next page').click()
  await expect(page.locator('.editor-paging')).toContainText('Page 2')
  await button('Previous page').click()
  await expect(page.locator('.editor-paging')).toContainText('Page 1')
  await page.locator('.note[id="mp-1"] .notehead').click()
  await expect(page.locator('output')).toHaveText('D♯5')
  await button('Raise a semitone').click()
  await expect(page.locator('output')).toHaveText('E5')
  await ready()
  const leaving = page.waitForEvent('dialog')
  await page.evaluate(() => history.back())
  const unload = await leaving
  assert.equal(unload.type(), 'beforeunload')
  await unload.dismiss()
  await editorPage()
  await expect(page.locator('output')).toHaveText('E5')
  for (const modifier of ['Control', 'Meta']) {
    await page.keyboard.press(modifier + '+z')
    await expect(page.locator('output')).toHaveText('D♯5')
    await expect(button('Undo')).toBeDisabled()
    await page.keyboard.press(modifier + '+Shift+z')
    await expect(page.locator('output')).toHaveText('E5')
    await expect(button('Redo')).toBeDisabled()
  }
  await button('Undo').click()
  const duration = page.getByLabel('Duration', { exact: true })
  await duration.selectOption('0.125')
  await expect(button('Redo')).toBeDisabled()
  await duration.press('Control+z')
  await expect(duration).toHaveValue('0.25')
  await duration.press('Control+y')
  await expect(duration).toHaveValue('0.125')
  await page.getByLabel('Staff', { exact: true }).selectOption('2')
  await button('Move later by a 32nd note').click()
  await button('Remove note').click()
  await expect(page.locator('output')).toHaveText('E5')
  await page.keyboard.press('Control+z')
  await expect(page.locator('output')).toHaveText('D♯5')
  await button('Redo').click()
  await expect(page.locator('output')).toHaveText('E5')
  await button('Undo').click()
  const title = page.getByLabel('Score title')
  const originalTitle = await title.inputValue()
  await title.selectText()
  await title.press('x')
  await expect(title).toHaveValue('x')
  await title.press('ControlOrMeta+z')
  await expect(title).toHaveValue(originalTitle)
  await expect(page.locator('output')).toHaveText('D♯5')
  await title.fill('Für Elise & test <edit>')
  await button('Undo').click()
  await expect(title).toHaveValue(originalTitle)
  await button('Redo').click()
  await expect(title).toHaveValue('Für Elise & test <edit>')
  await ready()
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('editor-mobile')
  const xml = (await file('MusicXML')).toString()
  assert(xml.includes('Für Elise &amp; test &lt;edit&gt;'))
  assert(!xml.includes('id="mp-'))
  assert.match(xml, /<sound tempo="93"/)
  assert.match(
    xml,
    /<step>D<\/step><alter>1<\/alter><octave>5<\/octave><\/pitch><duration>1<\/duration><voice>2<\/voice>/,
  )
  assert.equal((await file('PDF')).subarray(0, 4).toString(), '%PDF')
  assert.deepEqual(posted, [])
  await button('Save a copy').click()
  await expect.poll(() => items.length).toBe(1)
  await expect(page).toHaveURL(origin + '/library/' + items[0].id)
  await expect(page.getByRole('heading', { name: 'Für Elise & test <edit>' })).toBeVisible()
  await button('Edit MusicXML').click()
  await editorPage(items[0].id)
  await ready()
  await expect(button('Undo')).toBeDisabled()
  await expect(button('Redo')).toBeDisabled()
  await button('Next note').click()
  await expect(page.getByLabel('Staff', { exact: true })).toHaveValue('2')
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('0.125')
  await page.locator('.editor-scroll').press('ArrowDown')
  await expect(page.locator('output')).toHaveText('D5')
  await ready()
  await button('Save a copy').click()
  await expect.poll(() => items.length).toBe(2)
  await expect(page).toHaveURL(origin + '/library/' + items[0].id)
  await expect(page.getByRole('heading', { name: /\(edited\)/ })).toBeVisible()
  await libraryLink.click()
  await expect(page).toHaveURL(origin + '/library')
  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.locator('.record')).toHaveCount(2)
  await expect(page.locator('.record').first()).toContainText('(edited)')
  const cards = page.locator('.personal article')
  await expect(cards).toHaveCount(2)
  const thumbnails = cards.locator('.record-preview img')
  await expect(thumbnails).toHaveCount(2, { timeout: 15000 })
  await thumbnails.evaluateAll((images) => Promise.all(images.map((image) => image.decode())))
  await shot('library-cards')
  const preview = page.locator('.player')
  const cardPlay = cards.last().locator('.play')
  await expect(preview).toHaveCount(0)
  await cardPlay.click()
  await expect(preview.getByRole('button', { name: /^Pause / })).toBeVisible({ timeout: 15000 })
  await expect(preview.locator('img')).toHaveAttribute('src', await thumbnails.last().getAttribute('src'))
  await preview.getByRole('button', { name: /^Pause / }).click()
  await expect(cardPlay).toHaveAccessibleName(/^Play /)
  const seek = preview.getByRole('slider', { name: 'Playback position' })
  await seek.press('Home')
  await seek.press('ArrowRight')
  await expect(seek).toHaveValue('0.1')
  await shot('library-player')
  await button('Close player').click()
  await expect(preview).toHaveCount(0)
  await cardPlay.click()
  const cover = await thumbnails.last().boundingBox()
  await page.mouse.click(cover.x + cover.width / 2, cover.y + cover.height / 2)
  await expect(page).toHaveURL(origin + '/library/' + items[1].id)
  await expect(preview).toHaveCount(0)
  const viewer = page.getByRole('region', { name: 'Score viewer' })
  const pages = viewer.locator('img')
  await expect(pages.nth(1)).toBeVisible({ timeout: 15000 })
  await pages.evaluateAll((images) => Promise.all(images.map((image) => image.decode())))
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(button('Print score')).toBeEnabled()
  await expect(page.getByLabel('Preview position')).toHaveAttribute('max', /.+/)
  assert(Number(await page.getByLabel('Preview position').getAttribute('max')) > 30)
  await button('Zoom in').click()
  await expect(button('Reset zoom')).toHaveText('125%')
  await button('Two pages').click()
  await expect(viewer).toHaveAttribute('data-expanded', 'true')
  const left = await pages.first().boundingBox()
  const right = await pages.nth(1).boundingBox()
  assert.equal(left.y, right.y)
  assert(right.x >= left.x + left.width && right.x + right.width <= page.viewportSize().width)
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveAttribute('data-expanded', 'false')
  await page.reload()
  await expect(pages.nth(1)).toBeVisible({ timeout: 15000 })
  await shot('library-score')
  await button('Play measure 4').click()
  await expect(viewer.locator('[aria-current]')).toBeVisible()
  await expect(viewer.getByRole('button', { name: /^Pause / })).toBeVisible()
  await viewer.getByRole('button', { name: /^Pause / }).click()
  await button('Edit MusicXML').click()
  await editorPage(items[1].id)
  await page.reload()
  await editorPage(items[1].id)
  await ready()
  await button('Next note').click()
  await expect(page.locator('output')).toHaveText('D♯5')
  await button('Lower a semitone').click()
  const warning = page.waitForEvent('dialog')
  const closing = button('Close editor').click()
  const dialog = await warning
  await dialog.dismiss()
  await closing
  assert.equal(dialog.type(), 'confirm')
  await expect(page.locator('output')).toHaveText('D5')
  await page.keyboard.press('Control+z')
  await expect(page.locator('output')).toHaveText('D♯5')
  await button('Close editor').click()
  await expect(page).toHaveURL(origin + '/library/' + items[1].id)
  await expect(viewer).toBeVisible()
  await libraryLink.click()
  await expect(cards).toHaveCount(2)
  assert.deepEqual(posted, ['/api/library', '/api/library'])
  assert.deepEqual(errors, [])
  console.log('Editor routes, MusicXML import, keyboard history, downloads, privacy and signed-in save passed')
} finally {
  await browser.close()
}
