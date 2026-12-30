const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')

// Use a lower input sample rate for long fixtures to keep them under the upload cap.
function silence(channels, seconds = 1, rate = 44100) {
  const length = rate * 2 * channels * seconds
  const wav = Buffer.alloc(44 + length)
  wav.write('RIFF')
  wav.writeUInt32LE(36 + length, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(channels, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2 * channels, 28)
  wav.writeUInt16LE(2 * channels, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(length, 40)
  return wav
}

async function openConverter(page) {
  const converter = page.getByRole('link', { name: 'MP3 converter', exact: true })
  await expect(page.locator('.hero')).toBeVisible()
  await expect(converter).toHaveCount(0)
  await page.locator('footer a[href="/browse"]').click()
  await converter.click()
  await expect(page).toHaveURL(/\/mp3-converter$/)
  await expect(page.locator('nav a[href="/mp3-converter"], dialog')).toHaveCount(0)
  await expect(page.getByText('Up to 100 MB and 10 minutes')).toBeVisible()
}

// Called with a signed-in test account. The converter itself stays free for guests.
exports.verifyConverterHandoff = async function verifyConverterHandoff(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  await openConverter(page)
  await page.locator('main input[type=file]').setInputFiles({
    name: 'Silent.wav',
    mimeType: 'audio/wav',
    buffer: silence(1),
  })
  await button('Convert to MP3').click()
  await button('Use MP3 for sheet music').click()
  await expect(page.locator('.drop strong')).toContainText('.mp3')
  await expect(page.locator('input[name="playing-level"]')).toHaveCount(0)
  await expect(page).toHaveURL(/\/transcribe$/)
  await expect(page.locator('main input[type=url]')).toHaveCount(0)
  await page.locator('.logo').click()
}

// A signed-in visitor may already have a queued transcription in the shared layout.
async function verifyDownloadPrivacy(browser, origin) {
  const page = await browser.newPage()
  const user = { id: 'a'.repeat(64), avatar: 'keyboard', name: 'Demo', email: 'demo@example.test' }
  const row = {
    id: crypto.randomUUID(),
    title: 'Pending recording',
    owner: user.id,
    remote: true,
    awaitingScore: true,
    review: 'queued',
  }
  const requests = []
  await page.clock.install()
  await page.route(origin + '/api/store', (route) =>
    route.fulfill({ json: { user, authEnabled: true, owned: [], mode: 'disabled' } }),
  )
  await page.route(origin + '/api/sheets*', (route) => route.fulfill({ json: [] }))
  await page.route(origin + '/api/library*', (route) => {
    const url = new URL(route.request().url())
    requests.push(url.search)
    return route.fulfill({
      json: url.searchParams.has('summary') ? row : { items: [row], favorites: [], more: false },
    })
  })
  await page.goto(origin + '/mp3-converter', { waitUntil: 'networkidle' })
  await expect(page.getByRole('button', { name: 'Your account' })).toBeVisible()
  assert.deepEqual(requests, [], 'Opening the converter must not read the library')
  await page.locator('header .library').click()
  await expect(page.getByText(row.title)).toBeVisible()
  assert.deepEqual(requests, ['?offset=0'])
  await page.clock.fastForward(11000)
  await expect.poll(() => requests.at(-1)).toBe('?summary=' + row.id)
  await page.getByRole('link', { name: 'MP3 converter' }).click()
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()
  await expect(page.getByLabel('YouTube link')).toBeVisible()
  requests.length = 0
  await page.locator('main input[type=file]').setInputFiles({
    name: 'Silent.wav',
    mimeType: 'audio/wav',
    buffer: silence(1),
  })
  await page.getByRole('button', { name: 'Convert to MP3' }).click()
  await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download MP3' }).click()])
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('pageshow'))
  })
  await page.clock.fastForward(22000)
  await page.waitForLoadState('networkidle')
  assert.deepEqual(requests, [], 'Downloads, refocusing and pending reviews must not read the library')
  await page.close()
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'
    await verifyDownloadPrivacy(browser, origin)
    const button = (name) => page.getByRole('button', { name, exact: true })
    await page.goto(origin, { waitUntil: 'networkidle' })
    const unexpected = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.protocol.startsWith('http') && (url.origin !== origin || request.method() !== 'GET'))
        unexpected.push(url.pathname)
    })
    await openConverter(page)
    const input = page.locator('input[type=file]')
    await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()
    await expect(page.getByLabel('YouTube link')).toBeVisible()
    await expect(button('Convert to MP3')).toBeDisabled()
    await page.getByLabel('YouTube link').fill('https://example.com/watch?v=test')
    await button('Get audio').click()
    await expect(page.locator('main [role=alert]')).toContainText('YouTube video or Shorts link')
    await page.getByLabel('YouTube link').fill('')
    await input.setInputFiles({
      name: 'Unreadable.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from('invalid'),
    })
    await expect(page.locator('main [role=alert]')).toContainText('could not read')
    await expect(button('Convert to MP3')).toBeDisabled()
    await button('Replace').click()
    await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()
    await expect(page.getByLabel('YouTube link')).toBeVisible()
    await expect(page.locator('main [role=alert]')).toHaveCount(0)
    const cases = [1, 2].map((channels) => ({
      channels,
      file: { name: 'Silent.wav', mimeType: 'audio/wav', buffer: silence(channels) },
    }))
    if (process.env.TEST_SILENT_VIDEO) cases.push({ channels: 2, file: process.env.TEST_SILENT_VIDEO })
    for (const { channels, file } of cases) {
      await input.setInputFiles(file)
      await button('Convert to MP3').click()
      const link = page.getByRole('link', { name: 'Download MP3' })
      await expect(link).toBeVisible()
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
      assert.match(download.suggestedFilename(), /\.mp3$/)
      const bytes = await fs.readFile(await download.path())
      assert.equal(bytes[0], 255)
      const info = await link.evaluate(async (anchor) => {
        const ctx = new OfflineAudioContext(2, 1, 44100)
        const audio = await ctx.decodeAudioData(await (await fetch(anchor.href)).arrayBuffer())
        return { channels: audio.numberOfChannels, duration: audio.duration }
      })
      assert.equal(info.channels, channels)
      assert(Math.abs(info.duration - 1) < 0.1)
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/converter.png' })
    }
    await button('Use MP3 for sheet music').click()
    await expect(page.getByRole('heading', { name: 'Sign in to transcribe' })).toBeVisible()
    await expect(page.locator('dialog input[type=file]')).toHaveCount(0)
    await expect(button('Create sheet music')).toHaveCount(0)
    await button('Close window').click()
    await page.goto(origin + '/transcribe')
    await page.getByRole('link', { name: 'Convert a file to MP3' }).click()
    await expect(page).toHaveURL(origin + '/mp3-converter')
    // A stereo test signal with only the right channel active inside the selection.
    const signal = silence(2)
    for (let i = 0; i < 44100; i++) {
      const channel = i >= 8820 && i < 30870 ? 1 : 0
      signal.writeInt16LE(Math.round(16000 * Math.sin(i / 10)), 44 + i * 4 + channel * 2)
    }
    await input.setInputFiles({ name: 'Stereo.wav', mimeType: 'audio/wav', buffer: signal })
    const start = page.getByRole('slider', { name: 'Trim start' })
    const end = page.getByRole('slider', { name: 'Trim end' })
    await start.press('ArrowRight')
    await start.press('ArrowRight')
    const endTime = page.getByLabel('End time', { exact: true })
    await endTime.fill('0:00.7')
    await endTime.press('Enter')
    await expect(start).toHaveAttribute('aria-valuetext', '0:00.2')
    await expect(end).toHaveAttribute('aria-valuetext', '0:00.7')
    await button('Play selection').click()
    await expect(button('Play selection')).toBeVisible()
    await expect(page.getByLabel('Seek recording')).toHaveAttribute('aria-valuetext', '0:00.7')
    await button('Convert clip to MP3').click()
    const link = page.getByRole('link', { name: 'Download MP3' })
    const [clip] = await Promise.all([page.waitForEvent('download'), link.click()])
    assert.equal(clip.suggestedFilename(), 'Stereo-clip.mp3')
    const info = await link.evaluate(async (anchor) => {
      const ctx = new OfflineAudioContext(2, 1, 44100)
      const audio = await ctx.decodeAudioData(await (await fetch(anchor.href)).arrayBuffer())
      const peak = (i) => audio.getChannelData(i).reduce((max, x) => Math.max(max, Math.abs(x)), 0)
      return { left: peak(0), right: peak(1), duration: audio.duration }
    })
    assert(Math.abs(info.duration - 0.5) < 0.08)
    assert(info.left < 0.01 && info.right > 0.3)
    await page.getByLabel('File name').fill('Practice')
    await expect(link).toHaveAttribute('download', 'Practice.mp3')
    await page.getByLabel('Bitrate').selectOption('320')
    await expect(link).toHaveCount(0)
    await page.getByLabel('Fade in').selectOption('1')
    await page.getByLabel('Fade out').selectOption('1')
    await button('Loop selection').click()
    await button('Play selection').click()
    await page.waitForTimeout(750)
    await button('Pause selection').click({ timeout: 2000 })
    await button('Loop selection').click()
    await button('Convert clip to MP3').click()
    await expect(link).toBeVisible()
    const faded = await link.evaluate(async (anchor) => {
      const bytes = await (await fetch(anchor.href)).arrayBuffer()
      const size = bytes.byteLength
      const audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes)
      const right = audio.getChannelData(1)
      const peak = (start, end) => right.slice(start, end).reduce((max, x) => Math.max(max, Math.abs(x)), 0)
      return { size, first: peak(0, 3500), middle: peak(9500, 13500), last: peak(-2600) }
    })
    assert(faded.size > 19500 && faded.size < 24000)
    assert(faded.first < 0.2 && faded.last < 0.2 && faded.middle > 0.35)
    await button('Reset').click()
    await expect(link).toHaveCount(0)
    await expect(end).toHaveAttribute('aria-valuetext', '0:01.0')
    const mp3 = { name: 'Test.mp3', mimeType: 'audio/mpeg', buffer: await fs.readFile(await clip.path()) }
    await input.setInputFiles(mp3)
    await expect(button('Convert to MP3')).toBeEnabled()
    await end.press('ArrowLeft')
    await button('Convert clip to MP3').click()
    await expect(link).toBeVisible()
    await page.getByRole('link', { name: 'Back to upload' }).click()
    await expect(page).toHaveURL(origin + '/transcribe')
    await input.setInputFiles(mp3)
    await start.press('ArrowRight')
    await page.getByRole('link', { name: 'Export clip' }).click()
    await expect(page).toHaveURL(origin + '/mp3-converter')
    await expect(start).toHaveAttribute('aria-valuetext', '0:00.1')
    await page.getByRole('link', { name: 'Back to upload' }).click()
    await expect(page).toHaveURL(origin + '/transcribe')
    await expect(start).toHaveAttribute('aria-valuetext', '0:00.1')
    const long = { name: 'Long.wav', mimeType: 'audio/wav', buffer: silence(1, 600, 8000) }
    await input.setInputFiles(long)
    await expect(page.locator('main [role=alert]')).toContainText('up to 5 minutes')
    await page.goto(origin + '/mp3-converter')
    await input.setInputFiles({ ...long, name: 'TooLong.wav', buffer: silence(1, 601, 8000) })
    await expect(page.locator('main [role=alert]')).toContainText('up to 10 minutes')
    await input.setInputFiles(long)
    await expect(end).toHaveAttribute('aria-valuetext', '10:00.0', { timeout: 15000 })
    await expect(page.getByText(/For sheet music, trim/)).toBeVisible()
    await button('Convert to MP3').click()
    await expect(link).toBeVisible({ timeout: 90000 })
    await expect(button('Use MP3 for sheet music')).toHaveCount(0)
    assert(await link.evaluate(async (a) => (await (await fetch(a.href)).blob()).size > 14000000))
    await page.getByLabel('Start time').fill('9:59')
    await page.getByLabel('Start time').press('Enter')
    await button('Convert clip to MP3').click()
    await expect(button('Use MP3 for sheet music')).toBeEnabled()
    assert.deepEqual(unexpected, [])
    console.log('Guest MP3 conversion, stereo clipping, MP3 input, download, privacy and handoff passed')
  } finally {
    await browser.close()
  }
}
if (require.main === module)
  run().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
