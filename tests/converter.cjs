const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')

// One second of digital silence. Conversion must preserve duration and channels.
function silence(channels) {
  const length = 44100 * 2 * channels
  const wav = Buffer.alloc(44 + length)
  wav.write('RIFF')
  wav.writeUInt32LE(36 + length, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(channels, 22)
  wav.writeUInt32LE(44100, 24)
  wav.writeUInt32LE(length, 28)
  wav.writeUInt16LE(2 * channels, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(length, 40)
  return wav
}

async function openConverter(page) {
  const converter = page.getByRole('button', { name: 'MP3 converter', exact: true })
  await expect(page.locator('.hero')).toBeVisible()
  await expect(converter).toHaveCount(0)
  await page.locator('footer a[href="/browse"]').click()
  await converter.click()
}

// Called with a signed-in test account. The converter itself stays free for guests.
exports.verifyConverterHandoff = async function verifyConverterHandoff(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  await openConverter(page)
  await page.getByLabel('Optional reference link').fill('https://open.spotify.com/track/example')
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'Silent.wav',
    mimeType: 'audio/wav',
    buffer: silence(1),
  })
  await button('Convert to MP3').click()
  await button('Use MP3 for sheet music').click()
  await expect(page.getByRole('textbox', { name: 'Reference link', exact: true })).toHaveValue('https://open.spotify.com/track/example')
  await expect(page.locator('.drop strong')).toContainText('.mp3')
  await expect(page.getByRole('radio')).toHaveCount(3)
  await expect(page).toHaveURL(/\/transcribe$/)
  await page.locator('.logo').click()
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'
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
    const reference = page.getByLabel('Optional reference link')
    await reference.fill('https://youtu.be/example')
    await expect(page.getByRole('link', { name: 'YouTube Studio' })).toHaveAttribute(
      'href',
      'https://studio.youtube.com/',
    )
    await expect(button('Convert to MP3')).toBeDisabled()
    await reference.fill('https://open.spotify.com/track/example')
    await expect(page.getByText(/Spotify links are bookmarks only/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'YouTube Studio' })).toHaveCount(0)
    await expect(button('Convert to MP3')).toBeDisabled()
    await input.setInputFiles({
      name: 'Unreadable.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from('invalid'),
    })
    await expect(page.locator('dialog [role=alert]')).toContainText('could not read')
    await expect(button('Convert to MP3')).toBeDisabled()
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
    await button('Convert a file to MP3').click()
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
    await button('Reset').click()
    await expect(link).toHaveCount(0)
    await expect(end).toHaveAttribute('aria-valuetext', '0:01.0')
    const mp3 = { name: 'Test.mp3', mimeType: 'audio/mpeg', buffer: await fs.readFile(await clip.path()) }
    await input.setInputFiles(mp3)
    await expect(button('Convert to MP3')).toBeEnabled()
    await end.press('ArrowLeft')
    await button('Convert clip to MP3').click()
    await expect(link).toBeVisible()
    await button('Back to upload').click()
    await input.setInputFiles(mp3)
    await start.press('ArrowRight')
    await button('Export clip').click()
    await expect(start).toHaveAttribute('aria-valuetext', '0:00.1')
    await button('Back to upload').click()
    await expect(start).toHaveAttribute('aria-valuetext', '0:00.1')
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
