const { chromium, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
const origin = process.env.TEST_ORIGIN || 'http://localhost:3000'

// Exercise the embed lifecycle without loading external media or touching checkout.
const api = `
window.YT = { Player: class {
  constructor(element, options) {
    this.options = options
    this.element = document.createElement('iframe')
    this.element.title = 'YouTube video player'
    element.replaceWith(this.element)
    window.preview = options.videoId
    setTimeout(() => {
      if (options.videoId === 'Unavailable') options.events.onError()
      else options.events.onReady({ target: this })
    }, 10)
  }
  getDuration() { return this.options.videoId === 'ShortVideo1' ? 86 : 680 }
  loadVideoById(args) { window.selection = args; this.options.events.onStateChange({target: this, data: 1}) }
  pauseVideo() { this.options.events.onStateChange({target: this, data: 2}) }
  destroy() { this.element.remove(); window.preview = null }
}}
window.onYouTubeIframeAPIReady()
`

async function run() {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    // Serve a synthetic signal from the same endpoint as a published recording.
    let available = 0
    let reads = 0
    const video = process.env.TEST_TONE_VIDEO && (await readFile(process.env.TEST_TONE_VIDEO))
    let useVideo = false
    let workers = 0
    page.on('worker', () => workers++)
    function wav(seconds) {
      const buffer = Buffer.alloc(44 + seconds * 16000)
      buffer.write('RIFF')
      buffer.writeUInt32LE(buffer.length - 8, 4)
      buffer.write('WAVEfmt ', 8)
      buffer.writeUInt32LE(16, 16)
      buffer.writeUInt16LE(1, 20)
      buffer.writeUInt16LE(1, 22)
      buffer.writeUInt32LE(8000, 24)
      buffer.writeUInt32LE(16000, 28)
      buffer.writeUInt16LE(2, 32)
      buffer.writeUInt16LE(16, 34)
      buffer.write('data', 36)
      buffer.writeUInt32LE(buffer.length - 44, 40)
      for (let i = 44; i < buffer.length; i += 2) buffer.writeInt16LE(Math.round(8000 * Math.sin(i / 10)), i)
      return buffer
    }
    await page.route(origin + '/api/download', (route) => {
      const request = route.request()
      assert.equal(request.method(), 'POST')
      assert.equal(request.headers()['x-piano-user'], undefined)
      assert.deepEqual(request.postDataJSON(), { url: 'https://www.youtube.com/watch?v=Test_ID-123' })
      reads++
      if (available === 6 && useVideo) return route.fulfill({ contentType: 'video/mp4', body: video })
      return available
        ? route.fulfill({ contentType: 'audio/wav', body: wav(available) })
        : route.fulfill({ status: 404 })
    })
    await page.addInitScript(() => {
      window.showDirectoryPicker = () => {
        throw new Error('Directory picker opened')
      }
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    let filePickers = 0
    page.on('filechooser', () => filePickers++)
    let requests = 0
    await page.route('https://www.youtube.com/iframe_api', (route) => {
      requests++
      return route.fulfill({ contentType: 'application/javascript', body: api })
    })
    const link = page.getByLabel('YouTube link')
    const button = (name) => page.getByRole('button', { name, exact: true })
    for (const width of [1440, 375]) {
      useVideo = width === 375 && !!video
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin + '/transcribe')
      const before = requests
      const lookups = reads
      const pickers = filePickers
      available = 0
      await link.fill('https://www.youtube.com.example.com/watch?v=Test_ID-123')
      await button('Preview').click()
      await expect(page.locator('main [role=alert]')).toContainText('YouTube video')
      assert.equal(requests, before)
      await link.fill('https://youtu.be/Unavailable')
      await link.press('Enter')
      await expect(page.locator('main [role=alert]')).toContainText('couldn’t play')
      await button('Back to upload').click()
      await link.fill('https://youtu.be/Test_ID-123?t=10m5s')
      await button('Preview').click()
      await expect(page.getByText(/Move the selection within/)).toBeVisible()
      await expect(page.locator('main input[type=file]')).toHaveCount(0)
      await button('Back to upload').click()
      await link.evaluate((element) => {
        const data = new DataTransfer()
        data.setData('text/plain', 'https://youtu.be/Test_ID-123?t=2s&si=ignored&list=ignored')
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        )
      })
      const slider = (name) => page.getByRole('slider', { name, exact: true })
      await expect(slider('Clip start')).toHaveAttribute('aria-valuetext', '0:02.0')
      await expect(slider('Clip end')).toHaveAttribute('aria-valuetext', '0:32.0')
      const bounds = await slider('Clip start').boundingBox()
      const from = bounds.x + 11 + (2 / 680) * (bounds.width - 22)
      await page.mouse.move(from, bounds.y + 22)
      await page.mouse.down()
      await page.mouse.move(from + 6, bounds.y + 22, { steps: 5 })
      await page.mouse.up()
      await expect(slider('Clip start')).not.toHaveAttribute('aria-valuetext', '0:02.0')
      const startTime = page.getByLabel('Start time', { exact: true })
      await startTime.fill('2')
      await startTime.press('Enter')
      await slider('Clip end').press('End')
      await expect(slider('Clip end')).toHaveAttribute('aria-valuetext', '5:02.0')
      await slider('Clip start').press('ArrowRight')
      const time = page.getByLabel('End time', { exact: true })
      await time.fill('0:05')
      await time.press('Enter')
      await button('Play selection').click()
      assert.deepEqual(await page.evaluate(() => window.selection), {
        videoId: 'Test_ID-123',
        startSeconds: 2.1,
        endSeconds: 5,
      })
      await button('Pause preview').click()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/youtube-' + width + '.png' })
      await expect(page.locator('main input[type=file]')).toHaveCount(0)
      await expect(page.locator('main')).not.toContainText('matching file')
      assert.equal(reads, lookups)
      await button('Transcribe audio').click()
      await expect(page.getByText('This link has no recording in MaiPiano’s library.')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Sign in to transcribe' })).toHaveCount(0)
      await expect(page.locator('main input[type=file]')).toHaveCount(0)
      available = 1
      await button('Transcribe audio').click()
      await expect(page.locator('main [role=alert]')).toContainText('starts after')
      available = 4
      await button('Transcribe audio').click()
      await expect(page.locator('main [role=alert]')).toContainText('ends before')
      available = 6
      await button('Transcribe audio').click()
      await expect(page.getByRole('heading', { name: 'Sign in to transcribe' })).toBeVisible()
      await button('Close window').click()
      if (useVideo) {
        await expect(page.locator('main')).toContainText('YouTube clip.mp3')
        await expect(slider('Trim start')).toHaveAttribute('aria-valuetext', '0:00.0')
        await expect(slider('Trim end')).toHaveAttribute('aria-valuetext', /0:0[23]\.[90]/)
      } else {
        await expect(slider('Trim start')).toHaveAttribute('aria-valuetext', '0:02.1')
        await expect(slider('Trim end')).toHaveAttribute('aria-valuetext', '0:05.0')
      }
      assert.equal(reads, lookups + 4)
      assert.equal(await page.evaluate(() => window.preview), null)
      assert.equal(requests, before + 1)
      await button('Replace').click()
      await expect(button('Choose a file')).toBeVisible()
      await expect(link).toBeVisible()
      await expect(slider('Trim start')).toHaveCount(0)
      await expect(page.getByLabel('Score title')).toHaveCount(0)
      await link.fill('https://youtu.be/ShortVideo1')
      await button('Preview').click()
      await expect(slider('Clip end')).toHaveAttribute('aria-valuetext', '1:26.0')

      await page.goto(origin + '/mp3-converter')
      await expect(link).toBeVisible()
      await page.getByLabel('Bitrate').selectOption('320')
      await page.getByLabel('File name').fill('My clip')
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/converter-' + width + '.png' })
      await link.fill('https://youtu.be/Test_ID-123?t=1&end=4')
      await button('Preview').click()
      await expect(slider('Clip end')).toHaveAttribute('aria-valuetext', '0:04.0')
      await slider('Clip end').press('End')
      await expect(slider('Clip end')).toHaveAttribute('aria-valuetext', '10:01.0')
      await expect(page.getByText(/Move the selection within/)).toBeVisible()
      await expect(page.locator('main input[type=file]')).toHaveCount(0)
      await button('Back to converter').click()
      await link.fill('https://youtu.be/Test_ID-123?t=1&end=4')
      await link.press('Enter')
      await expect(button('Convert to MP3')).toBeVisible()
      const useFile = button('Use a file from this device')
      await expect(useFile).toBeVisible()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      if (process.env.TEST_SCREENSHOTS)
        await page.screenshot({ path: process.env.TEST_SCREENSHOTS + '/converter-clip-' + width + '.png' })
      const encoders = workers
      assert.equal(reads, lookups + 4, 'Preview should not download a recording')
      available = 0
      await button('Convert to MP3').click()
      await expect(page.getByText(/Choose your audio or video file/)).toBeVisible()
      await expect(page.locator('main')).not.toContainText('This link has no recording')
      await expect(button('Sign in to check your private recordings')).toHaveCount(0)
      assert.equal(filePickers, pickers)
      const [picker] = await Promise.all([page.waitForEvent('filechooser'), useFile.click()])
      await picker.setFiles({ name: 'short.wav', mimeType: 'audio/wav', buffer: wav(2) })
      await expect(page.locator('main [role=alert]')).toContainText('ends before')
      await expect(slider('Clip start')).toHaveAttribute('aria-valuetext', '0:01.0')
      const localFile = useVideo
        ? { name: 'own.mp4', mimeType: 'video/mp4', buffer: video }
        : { name: 'own.wav', mimeType: 'audio/wav', buffer: wav(6) }
      await page.locator('main input[type=file]').setInputFiles(localFile)
      const download = page.getByRole('link', { name: 'Download MP3' })
      await expect(download).toHaveAttribute('download', 'My clip.mp3')
      await expect(slider('Trim start')).toHaveAttribute('aria-valuetext', '0:01.0')
      await expect(slider('Trim end')).toHaveAttribute('aria-valuetext', '0:04.0')
      await button('Replace').click()
      await link.fill('https://youtu.be/Test_ID-123?t=1&end=4')
      await link.press('Enter')
      await expect(slider('Clip end')).toHaveAttribute('aria-valuetext', '0:04.0')
      await page.locator('main input[type=file]').setInputFiles(localFile)
      await expect(download).toBeVisible()
      assert.equal(reads, lookups + 5, 'Local files must bypass the recording lookup')
      await button('Replace').click()
      await page.getByLabel('File name').fill('My clip')
      await link.fill('https://youtu.be/Test_ID-123?t=1&end=4')
      await link.press('Enter')
      available = 6
      await button('Convert to MP3').click()
      await expect(slider('Trim start')).toHaveAttribute('aria-valuetext', '0:01.0')
      await expect(slider('Trim end')).toHaveAttribute('aria-valuetext', '0:04.0')
      assert.equal(await page.evaluate(() => window.preview), null)
      await expect(download).toHaveAttribute('download', 'My clip.mp3')
      assert(workers > encoders, 'MP3 encoding must run in the browser worker')
      assert.equal(reads, lookups + 6)
      const clip = await download.evaluate(async (anchor) => {
        const bytes = await (await fetch(anchor.href)).arrayBuffer()
        const size = bytes.byteLength
        const audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes)
        return {
          duration: audio.duration,
          size,
          peak: Math.max(...audio.getChannelData(0).slice(10000, 12000)),
        }
      })
      assert(Math.abs(clip.duration - 3) < 0.1 && clip.size > 119000 && clip.peak > 0.05)
      await button('Replace').click()
      await expect(link).toBeVisible()
      await expect(download).toHaveCount(0)
      await link.fill('https://youtu.be/ShortVideo1')
      await button('Preview').click()
      await expect(slider('Clip end')).toHaveAttribute('aria-valuetext', '1:26.0')
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      assert.equal(requests, before + 2)
      assert.equal(filePickers, pickers + 1)
    }
    assert.deepEqual(errors, [])
    console.log('YouTube preview, transcription handoff and MP3 export passed on desktop and mobile.')
  } finally {
    await browser.close()
  }
}
module.exports = { api }
if (require.main === module)
  run().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
