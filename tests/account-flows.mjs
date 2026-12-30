// Run against a fresh production build. These HTTP stand-ins are test processes only.
import { checkoutFixture } from './checkout-fixture.mjs'
import { api as videoPlayer } from './youtube.cjs'
import { verifyTranscription } from './flows.cjs'
import { sheetUploads } from './sheet-uploads.mjs'
import { passwordFlows } from './password-flows.mjs'
import { fixture } from './s3-fixture.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { collection } from '../lib/collection.ts'
import { changeOrders, purchased } from '../lib/orders.ts'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { chromium, expect } from '@playwright/test'
import { renderMp3 } from '../lib/piano.ts'
import { playingLevels } from '../lib/score.ts'
import { readFile } from 'node:fs/promises'

const mock = await fixture()
process.env.PIANO_INFERENCE_URL = 'http://127.0.0.1:1'
process.env.PIANO_INFERENCE_TOKEN = 'x'.repeat(32)
const queued = process.env.TEST_QUEUE === '1'
const queue = queued ? await (await import('./sqs-fixture.mjs')).queueFixture() : undefined
const password = randomBytes(48).toString('hex')
const user = {
  id: createHash('sha256').update('google:test-player').digest('hex'),
  email: 'player@example.test',
}
const library = collection(user.id)
const items = async () => (await library.list(0)).items
const audio = () => [...mock.objects.entries()].find(([path]) => path.includes('/audio/'))?.[1].body
const order = {
  id: crypto.randomUUID(),
  user_id: user.id,
  piece: 'clair-de-lune',
  live: false,
  cents: 499,
  status: 'pending',
  session_id: null,
  events: [],
  intent_id: null,
}
const session = {
  id: 'cs_test_example',
  client_reference_id: user.id,
  mode: 'payment',
  currency: 'usd',
  amount_total: 499,
  metadata: {
    app: 'mypiano',
    user: user.id,
    order: order.id,
    piece: order.piece,
  },
  payment_intent: 'pi_test',
  status: 'complete',
  payment_status: 'paid',
  livemode: false,
}
await changeOrders(user.id, false, (orders) => orders.push(order))
const port = Number(process.env.PIANO_TEST_PORT || 3199)
const origin = 'http://127.0.0.1:' + port
const checkout = await checkoutFixture(user.id, origin)
const secret = 'whsec_local_integration_test'
const server = spawn(
  process.execPath,
  [
    // Match the deployed function that rejected jwks-rsa's require('jose').
    '--no-experimental-require-module',
    '--import',
    './tests/openai-fixture.mjs',
    '--import',
    './tests/stripe-fixture.mjs',
    'node_modules/next/dist/bin/next',
    'start',
    '-H',
    '127.0.0.1',
    '-p',
    String(port),
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      TRANSCRIPTION_V2: '1',
      PIANO_SPECIALIST: '1',
      STORE_ORIGIN: origin,
      CHECKOUT_FIXTURE_PORT: checkout.port,
      FIREBASE_PROJECT_ID: 'demo-maipiano',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIREBASE_WEB_API_KEY: 'fixture-api-key',
      FIREBASE_APP_ID: '1:111111111:web:fixture',
      SESSION_SECRET: password,
      OPENAI_API_KEY: queued ? '' : 'fixture-openai',
      REVIEW_QUEUE_URL: queue?.url ?? '',
      AWS_ENDPOINT_URL_SQS: queue?.origin ?? '',
      OPENAI_MONTHLY_BUDGET_USD: '90',
      STRIPE_SECRET_KEY: 'sk_test_local',
      STRIPE_MONTHLY_PRICE_ID: 'price_monthly',
      STRIPE_WEBHOOK_SECRET: secret,
    },
  },
)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error('Test server failed to start')
    if (await fetch(origin + '/api/store').catch(() => false)) break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  await passwordFlows(browser, origin, password)
  const context = await browser.newContext()
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(origin, { waitUntil: 'networkidle' })
  const api = page.request
  const readiness = await api.head(origin + '/api/store')
  assert.equal(readiness.status(), 204)
  assert.match(readiness.headers()['cache-control'], /no-store/)
  const getStore = async () => await (await api.get(origin + '/api/store')).json()
  assert.equal((await getStore()).user, null)
  assert.equal((await getStore()).audioReview, false)
  const review = (from) =>
    api.post(origin + '/api/notation', {
      headers: {
        origin: from,
        'x-piano-user': user.id,
        'content-type': 'application/json',
      },
      data: { action: 'prepare', mode: 'hybrid', id: crypto.randomUUID(), size: 2 },
    })
  assert.equal((await review(origin)).status(), 401)
  assert.equal((await review('https://other.invalid')).status(), 403)
  assert.equal((await api.get(origin + '/api/library')).status(), 401)
  assert.equal(
    (
      await api.post(origin + '/api/checkout', {
        headers: { origin },
        data: { id: order.piece },
      })
    ).status(),
    401,
  )
  const digest = createHash('sha256').update('Test_ID-123').digest('hex')
  const videoURL = 'https://youtu.be/Test_ID-123?t=2&end=5&list=ignored'
  const downloadRecording = (owner, url = videoURL, from = origin) =>
    api.post(origin + '/api/download', {
      headers: { origin: from, ...(owner && { 'x-piano-user': owner }) },
      data: { url },
    })
  assert.equal((await downloadRecording(undefined, videoURL, 'https://other.invalid')).status(), 403)
  assert.equal((await downloadRecording(undefined, 'https://example.org/?q=youtube.com')).status(), 400)
  assert.equal((await downloadRecording(undefined, { url: videoURL })).status(), 400)
  assert.equal((await downloadRecording(user.id)).status(), 401)
  const linked = (action, owner = user.id, ref = digest) =>
    api.post(origin + '/api/transcribe/source', {
      headers: { origin, 'x-piano-user': owner },
      data: { action, digest: ref },
    })
  assert.equal((await linked('read')).status(), 401)
  const published = () =>
    api.post(origin + '/api/transcribe/source', {
      headers: { origin },
      data: { action: 'catalog', digest },
    })
  const sourcePath = (owner) => '/fixture-bucket/app/users/' + owner + '/audio/youtube/' + digest + '.mp3'
  const videoPath = (owner) => sourcePath(owner).replace(/\.mp3$/, '.video')
  const catalogMP3 = { type: 'audio/mpeg', body: Buffer.from('published'), etag: '"fixture"' }
  const original = { type: 'video/mp4', body: Buffer.from('original'), etag: '"fixture"' }
  assert.equal((await published()).status(), 404)
  mock.objects.set(videoPath(user.id), original)
  assert.equal((await published()).status(), 404)
  assert.equal((await downloadRecording()).status(), 404)
  mock.objects.set(videoPath('catalog'), original)
  const publicVideo = await published()
  assert.equal(publicVideo.status(), 200)
  assert.equal(publicVideo.headers()['content-type'], 'video/mp4')
  assert.match(publicVideo.headers()['cache-control'], /no-store/)
  assert.deepEqual(await publicVideo.body(), original.body)
  const videoDownload = await downloadRecording()
  assert.equal(videoDownload.headers()['content-type'], original.type)
  assert.deepEqual(await videoDownload.body(), original.body)
  mock.objects.set(sourcePath('catalog'), catalogMP3)
  assert.deepEqual(await (await published()).body(), catalogMP3.body)
  const mp3Download = await downloadRecording()
  assert.equal(mp3Download.headers()['content-type'], 'audio/mpeg')
  assert.equal(mp3Download.headers()['content-disposition'], 'attachment; filename="recording.mp3"')
  assert.match(mp3Download.headers()['cache-control'], /no-store/)
  assert.deepEqual(await mp3Download.body(), catalogMP3.body)
  assert.equal((await linked('read')).status(), 401)
  mock.objects.delete(sourcePath('catalog'))
  mock.objects.delete(videoPath('catalog'))
  mock.objects.delete(videoPath(user.id))
  const transcribe = (data, owner = user.id) =>
    api.post(origin + '/api/transcribe', { headers: { origin, 'x-piano-user': owner }, data })
  assert.equal((await transcribe({ digest: 'a'.repeat(64) })).status(), 401)
  const model = (id) => api.get(origin + '/api/transcribe/' + id + '/model.json')
  assert.equal((await model(order.id)).status(), 401)
  assert.equal((await api.get(origin + '/model/model.json')).status(), 404)
  await page.getByRole('link', { name: 'Upload audio', exact: true }).click()
  await expect(page.getByLabel('Piano style')).toHaveCount(0)
  await expect(page.getByLabel('PDF spacing')).toHaveCount(0)
  await button('Sign in to transcribe').click()
  await expect(page.getByRole('heading', { name: 'Sign in to transcribe' })).toBeVisible()
  await expect(button('Continue with Google')).toBeVisible()
  const signIn = async (idToken, from = origin) =>
    api.post(origin + '/auth/login', {
      headers: { origin: from },
      data: { idToken, refreshToken: 'fixture' },
    })
  assert.equal((await signIn('invalid')).status(), 401)
  assert.equal((await signIn('invalid', 'https://other.invalid')).status(), 403)
  assert.equal((await getStore()).user, null)
  // Seed the emulator for the Google account chooser, then sign in via the web SDK.
  const fixture = await api.post(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fixture-api-key',
    {
      data: {
        requestUri: origin,
        postBody: new URLSearchParams({
          providerId: 'google.com',
          id_token: JSON.stringify({
            sub: 'test-player',
            email: user.email,
            email_verified: true,
            picture: origin + '/icon.svg?v=' + 'x'.repeat(1550),
          }),
        }).toString(),
        returnSecureToken: true,
      },
    },
  )
  assert.ok(fixture.ok())
  const { idToken, refreshToken } = await fixture.json()
  const [header, payload] = idToken.split('.')
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
  for (const invalid of [
    { auth_time: 1 },
    { email_verified: false },
    { aud: 'different-project' },
    { firebase: { ...claims.firebase, sign_in_provider: 'password' } },
  ]) {
    const token =
      header + '.' + Buffer.from(JSON.stringify({ ...claims, ...invalid })).toString('base64url') + '.'
    assert.equal((await signIn(token)).status(), 401)
  }
  // The long picture claim pushes the sealed token pair past the single-cookie limit.
  const sessionCookies = async () =>
    (await page.context().cookies()).filter((cookie) => cookie.name.startsWith('maipiano_session'))
  const longLogin = await api.post(origin + '/auth/login', {
    headers: { origin },
    data: { idToken, refreshToken },
  })
  assert.equal(longLogin.status(), 200)
  const chunks = await sessionCookies()
  assert.ok(chunks.length > 1 && chunks.every((cookie) => cookie.httpOnly))
  assert.equal((await getStore()).user.id, user.id)
  assert.equal((await api.post(origin + '/auth/logout', { headers: { origin } })).status(), 200)
  assert.equal((await sessionCookies()).length, 0)
  const loginResponse = page
    .waitForResponse((r) => r.url() === origin + '/auth/login', { timeout: 35000 })
    .catch(() => null)
  const pending = page.waitForEvent('popup')
  await button('Continue with Google').click()
  const popup = await pending
  // Let the local identity chooser finish loading before selecting the account.
  await popup.waitForLoadState('networkidle')
  await popup.getByText(user.email, { exact: false }).first().click({ timeout: 5000 })
  assert.equal((await loginResponse)?.status(), 200)
  await expect(button('Your account')).toBeVisible({ timeout: 20000 })
  await page.waitForURL((url) => url.pathname === '/transcribe' && !url.hash, { timeout: 20000 })
  await expect(page.getByRole('heading', { name: 'Upload audio' })).toBeVisible()
  await expect(page.getByLabel('Piano style')).toHaveCount(0)
  await expect(page.getByLabel('PDF spacing')).toHaveCount(0)
  await page.locator('header .library').click()
  assert.equal((await model(order.id)).status(), 403)
  assert.equal((await review(origin)).status(), 402)
  assert.equal((await transcribe({ digest: 'a'.repeat(64) }, 'someone-else')).status(), 401)
  await expect(page.locator('.identity')).toContainText(user.email)
  assert.equal((await getStore()).user.id, user.id)
  assert.equal(
    (
      await api.get(origin + '/api/library', {
        headers: { 'x-piano-user': crypto.randomUUID() },
      })
    ).status(),
    401,
  )
  assert.equal(
    (
      await api.post(origin + '/api/library', {
        headers: { origin: 'https://other.invalid', 'x-piano-user': user.id },
        data: { action: 'delete', id: crypto.randomUUID() },
      })
    ).status(),
    403,
  )
  console.log('Firebase Google popup, token checks, session and account boundaries passed')
  {
    const other = 'd'.repeat(64)
    const bytes = process.env.TEST_LINKED_MP3
      ? await readFile(process.env.TEST_LINKED_MP3)
      : Buffer.from('fixture')
    mock.objects.set(sourcePath(other), { type: 'audio/mpeg', body: bytes, etag: '"fixture"' })
    assert.equal((await downloadRecording(other)).status(), 401)
    assert.equal((await downloadRecording(user.id)).status(), 404)
    assert.equal((await linked('read', other)).status(), 401)
    assert.equal((await linked('read', user.id, '../other')).status(), 400)
    assert.equal((await linked('read')).status(), 404)
    assert.deepEqual(await (await linked('check')).json(), { available: false })
    mock.objects.delete(sourcePath(other))
    mock.objects.set(sourcePath('catalog'), catalogMP3)
    assert.deepEqual(await (await downloadRecording(user.id)).body(), catalogMP3.body)
    assert.deepEqual(await (await linked('read')).body(), catalogMP3.body)
    mock.objects.set(videoPath(user.id), original)
    assert.deepEqual(await (await downloadRecording(user.id)).body(), original.body)
    assert.deepEqual(await (await linked('read')).body(), original.body)
    assert.deepEqual(await (await published()).body(), catalogMP3.body)
    assert.deepEqual(await (await linked('check')).json(), { available: true })
    mock.objects.delete(videoPath(user.id))
    mock.objects.set(sourcePath(user.id), { type: 'audio/mpeg', body: bytes, etag: '"fixture"' })
    assert.deepEqual(await (await downloadRecording()).body(), catalogMP3.body)
    assert.deepEqual(await (await downloadRecording(user.id)).body(), bytes)
    assert.deepEqual(await (await published()).body(), catalogMP3.body)
    assert.deepEqual(await (await linked('read')).body(), bytes)
    mock.objects.delete(sourcePath('catalog'))
    assert.equal((await published()).status(), 404)
    assert.deepEqual(await (await linked('check')).json(), { available: true })
    const response = await linked('read')
    assert.match(response.headers()['cache-control'], /no-store/)
    assert.deepEqual(await response.body(), bytes)
    if (process.env.TEST_LINKED_MP3) {
      const isolated = await browser.newContext({ storageState: await context.storageState() })
      const tab = await isolated.newPage()
      let pickerOpened = false
      tab.on('filechooser', () => {
        pickerOpened = true
      })
      await tab.route('https://www.youtube.com/iframe_api', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: videoPlayer,
        }),
      )
      await tab.goto(origin + '/transcribe')
      await tab.locator('main input[type=file]').setInputFiles({
        name: 'Replace me.mp3',
        mimeType: 'audio/mpeg',
        buffer: bytes,
      })
      await tab.getByRole('radio', { name: 'One instrument' }).check()
      await expect(tab.getByText('Draft saved in this browser for 24 hours.')).toBeVisible()
      await tab.reload()
      await expect(tab.getByRole('radio', { name: 'One instrument' })).toBeVisible()
      await expect(tab.getByRole('radio', { name: 'One instrument' })).toBeChecked()
      await tab.getByRole('button', { name: 'Replace', exact: true }).click()
      await expect(tab.getByRole('button', { name: 'Choose a file' })).toBeVisible()
      await expect(tab.getByLabel('YouTube link')).toHaveValue('')
      await expect(tab.getByRole('button', { name: 'Create sheet music' })).toBeDisabled()
      await expect(tab.getByRole('slider', { name: 'Trim start' })).toHaveCount(0)
      assert.equal(pickerOpened, false)
      await tab.reload()
      await expect(tab.getByLabel('YouTube link')).toBeVisible()
      await tab.getByLabel('YouTube link').fill('https://youtu.be/Test_ID-123?t=1&end=4')
      await tab.getByRole('button', { name: 'Preview', exact: true }).click()
      await expect(tab.locator('main input[type=file]')).toHaveCount(0)
      await tab.getByRole('combobox', { name: 'Recording', exact: true }).selectOption('mix')
      const optIn = tab.getByRole('checkbox', { name: 'Send audio to OpenAI for GPT piano transcription' })
      await expect(optIn).not.toBeChecked()
      await optIn.check()
      await tab.getByRole('button', { name: 'Transcribe audio', exact: true }).click()
      await expect(tab.getByRole('heading', { name: 'Review your order' })).toBeVisible()
      await expect(tab.getByText('0:01.0 to 0:04.0')).toBeVisible()
      await expect(tab.getByText('Multiple instruments', { exact: true })).toBeVisible()
      await expect(tab.getByText('GPT with Basic Pitch')).toBeVisible()
      assert.equal(checkout.sessions.size, 0)
      await tab.getByRole('button', { name: 'Back to upload' }).click()
      await expect(tab.getByRole('slider', { name: 'Trim start' })).toHaveAttribute(
        'aria-valuetext',
        '0:01.0',
      )
      await expect(tab.getByRole('slider', { name: 'Trim end' })).toHaveAttribute('aria-valuetext', '0:04.0')
      await expect(tab.getByRole('radio', { name: 'Multiple instruments' })).toBeChecked()
      await expect(optIn).toBeChecked()
      await tab.goto(origin + '/mp3-converter')
      await tab.getByLabel('YouTube link').fill('https://youtu.be/Test_ID-123?t=2&end=5')
      await tab.getByRole('button', { name: 'Preview', exact: true }).click()
      await tab.getByRole('button', { name: 'Convert to MP3', exact: true }).click()
      await expect(tab.getByRole('slider', { name: 'Trim start' })).toHaveAttribute(
        'aria-valuetext',
        '0:02.0',
      )
      await expect(tab.getByRole('slider', { name: 'Trim end' })).toHaveAttribute('aria-valuetext', '0:05.0')
      await expect(tab.getByRole('link', { name: 'Download MP3' })).toHaveAttribute('href', /^blob:/)
      await isolated.close()
    }
    mock.objects.delete(sourcePath(user.id))
    console.log('Private linked audio and account isolation passed')
  }
  await sheetUploads(page, origin, browser, user)
  await page.getByRole('link', { name: 'MaiPiano.com home' }).click()
  const save = button('Save to favorites: Clair de Lune')
  const remove = button('Remove from favorites: Clair de Lune')
  const publicCount = async () => {
    const response = await fetch(origin + '/api/likes')
    assert.equal(response.status, 200)
    const counts = await response.json()
    assert(Object.values(counts).every(Number.isSafeInteger))
    assert(!JSON.stringify(counts).includes(user.id))
    return counts['clair-de-lune']
  }
  await expect(page.locator('.card .like-count, .card .lucide-heart')).toHaveCount(0)
  await page.getByRole('link', { name: 'Clair de Lune', exact: true }).click()
  await expect(save.locator('.like-count')).toHaveText('0')
  await save.click()
  await expect(remove.locator('.like-count')).toHaveText('1')
  await expect.poll(publicCount).toBe(1)
  await page.reload()
  await expect(remove.locator('.like-count')).toHaveText('1')
  await remove.click()
  await expect(save.locator('.like-count')).toHaveText('0')
  await expect.poll(publicCount).toBe(0)
  await save.click()
  await expect.poll(publicCount).toBe(1)
  await expect.poll(async () => (await library.list(0)).favorites.length).toBe(1)
  await page.locator('header .library').click()
  await page.getByRole('link', { name: 'Favorites (1)' }).click()
  await expect(page.locator('main article')).toContainText('Clair de Lune')
  await expect(page.locator('.card .like-count, .card .lucide-heart')).toHaveCount(0)
  await button('Play Clair de Lune').click()
  const previewPlayer = page.locator('.player')
  await expect(previewPlayer.getByRole('button', { name: 'Pause Clair de Lune' })).toBeVisible()
  await expect(previewPlayer).toContainText('Clair de Lune')
  await page.getByRole('link', { name: 'My scores' }).click()
  await expect(page.locator('.player')).toHaveCount(0)
  const source = JSON.parse(await readFile('private/scores/prelude-in-c-major.json', 'utf8'))
  const excerpt = await renderMp3(
    {
      ...source,
      notes: source.notes.map(([s, p, l, v]) => ({
        start: s / 8,
        pitch: p,
        duration: l / 8,
        velocity: v / 127,
      })),
    },
    5,
  )
  const bytes = Buffer.from(await excerpt.arrayBuffer())
  await page.getByRole('link', { name: 'Upload audio', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'My test.mp3',
    mimeType: 'audio/mpeg',
    buffer: bytes,
  })
  const trimStart = page.getByRole('slider', { name: 'Trim start' })
  const trimEnd = page.getByRole('slider', { name: 'Trim end' })
  await trimStart.press('Shift+ArrowRight')
  await trimEnd.press('Home')
  for (let i = 0; i < 3; i++) await trimEnd.press('Shift+ArrowRight')
  const checkClip = async () => {
    await expect(trimStart).toHaveAttribute('aria-valuetext', '0:01.0')
    await expect(trimEnd).toHaveAttribute('aria-valuetext', '0:04.1')
  }
  await checkClip()
  const levelPicker = page.locator('input[name="playing-level"]')
  await expect(levelPicker).toHaveCount(0)
  const mix = page.getByRole('radio', { name: 'Multiple instruments' })
  await expect(mix).not.toBeChecked()
  await mix.check()
  const methods = page.getByRole('group', { name: 'Transcription method' })
  const method = (name) => methods.getByRole('radio', { name })
  await expect(method('In browser')).toBeChecked()
  await method('Full song for piano').check()
  await expect(method('Full song for piano')).toBeChecked()
  await page.screenshot({ path: 'test-results/workbench/sources.png', fullPage: true })
  await page.setViewportSize({ width: 375, height: 812 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await page.getByRole('group', { name: 'What’s in your recording?' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/workbench/sources-mobile.png', fullPage: true })
  await method('Isolate piano').check()
  await expect(method('Isolate piano')).toBeChecked()
  await method('In browser').check()
  await page.setViewportSize({ width: 1280, height: 800 })
  const sendAudio = page.getByLabel(/Send audio to OpenAI/)
  await expect(sendAudio).not.toBeChecked()
  await sendAudio.check()
  await expect(page.getByLabel('Piano style')).toHaveCount(0)
  await page.getByLabel('Composer / Artist', { exact: true }).fill('Test pianist')
  await expect(page.getByLabel(/Save original audio/)).toHaveCount(0)
  await button('Create sheet music').click()
  const payIfNeeded = async (cancelFirst = false) => {
    const pay = button('Pay $4.99 with Stripe')
    await expect(pay).toBeVisible()
    await expect(page.getByText('Piano style')).toHaveCount(0)
    await expect(page.getByText('PDF spacing')).toHaveCount(0)
    if (cancelFirst) {
      await page.screenshot({ path: 'test-results/paywall.png' })
      await expect(page.getByText('Multiple instruments', { exact: true })).toBeVisible()
      await expect(page.getByText('0:01.0 to 0:04.1')).toBeVisible()
      await button('Play selection').click()
      await button('Pause selection').click()
      await page.setViewportSize({ width: 375, height: 812 })
      await expect(pay).toBeInViewport({ ratio: 1 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page.screenshot({ path: 'test-results/paywall-mobile.png', fullPage: true })
      await page.setViewportSize({ width: 1280, height: 800 })
      await button('Back to upload').click()
      await checkClip()
      await page.reload()
      await checkClip()
      await expect(page.getByLabel('Composer / Artist', { exact: true })).toHaveValue('Test pianist')
      await expect(mix).toBeChecked()
      await expect(sendAudio).toBeChecked()
      const otherTab = await page.context().newPage()
      await otherTab.goto(origin + '/transcribe')
      await expect(otherTab.getByRole('slider', { name: 'Trim end' })).toHaveAttribute(
        'aria-valuetext',
        '0:04.1',
      )
      await otherTab.getByLabel('Composer / Artist', { exact: true }).fill('Edited in another tab')
      await otherTab.getByRole('button', { name: 'Create sheet music' }).click()
      await expect(otherTab.getByRole('heading', { name: 'Review your order' })).toBeVisible()
      await otherTab.close()
      await page.reload()
      await expect(page.getByLabel('Composer / Artist', { exact: true })).toHaveValue('Edited in another tab')
      await page.getByLabel('Composer / Artist', { exact: true }).fill('Test pianist')
      await button('Create sheet music').click()
      await pay.click()
      await page.getByText('Cancel', { exact: true }).click()
      await checkClip()
      await expect(sendAudio).toBeChecked()
      await expect(mix).toBeChecked()
      await expect(page.getByLabel('Piano style')).toHaveCount(0)
      await expect(levelPicker).toHaveCount(0)
      await expect(page.getByLabel('PDF spacing')).toHaveCount(0)
      assert.equal((await model(checkout.sessions.get('cs_test_0').metadata.order)).status(), 403)
      assert.equal((await items()).length, 0)
      await button('Create sheet music').click()
    }
    await pay.click()
    await page.getByText('Complete test payment').click()
    await page.waitForURL('**/transcribe/generating*', { timeout: 15000 })
    await expect(page.locator('main')).toContainText('Payment confirmed', { timeout: 15000 })
    await expect(button('Create sheet music')).toHaveCount(0)
    if (cancelFirst) assert.equal(checkout.sessions.size, 1)
  }
  await payIfNeeded(true)
  await expect.poll(async () => (await items()).length, { timeout: 40000 }).toBe(1)
  assert.equal(audio(), undefined)
  if (queue) {
    await expect(page.locator('main')).toContainText('You can close this tab')
    await expect(page.locator('main')).toContainText('about 1 minute')
    const steps = page.getByRole('list', { name: 'Transcription progress' })
    await expect(steps.getByRole('listitem')).toHaveText([
      'File received',
      'Listening',
      'Detecting notes',
      'Creating score',
    ])
    await expect(steps.locator('[aria-current=step]')).toContainText('Creating score')
    await expect(page.getByRole('timer')).toContainText(/Elapsed \d+:\d{2}/)
    await page.screenshot({ path: 'test-results/workbench/generating.png' })
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await page.screenshot({
      path: 'test-results/workbench/generating-mobile.png',
      fullPage: true,
    })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.emulateMedia({
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    })
    await page.reload({ waitUntil: 'networkidle' })
    await expect(page.locator('main')).toContainText('Queued for review')
    await expect(page.locator('main progress')).toHaveCount(0)
    await queue.deliver(user.id)
  }
  const scoreURL = origin + '/library/' + checkout.sessions.get('cs_test_0').metadata.order
  await expect(page).toHaveURL(scoreURL, { timeout: 25000 })
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect(page.locator('aside[aria-label="Score details"]')).toContainText('Adaptive')
  await expect(page.locator('aside[aria-label="Score details"]')).toContainText('3/8')
  await expect(page.locator('.info')).toContainText('GPT transcription')
  const details = page.locator('aside[aria-label="Score details"]')
  await expect(details).not.toContainText('PDF spacing')
  await expect(details).not.toContainText('Piano style')
  for (const value of ['No sharps or flats', '96 BPM'])
    await expect(details).toContainText(value)
  await expect(details.locator('select')).toHaveCount(0)
  await expect(button('Adjust score')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Score viewer' }).locator('img').first()).toBeVisible({
    timeout: 15000,
  })
  await page.screenshot({ path: 'test-results/workbench/score-details.png' })
  const ratingDialog = page.getByRole('dialog', { name: 'Rate this transcription' })
  const star = button('Rate 3 out of 5 stars')
  await star.click()
  await expect(ratingDialog).toBeVisible()
  const permission = ratingDialog.getByRole('checkbox')
  await expect(permission).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(ratingDialog).toHaveCount(0)
  await star.click()
  await button('Left hand').click()
  await button('Right hand').click()
  await button('Hand balance').click()
  await ratingDialog.getByRole('textbox').fill('  The bass jumps too far.  ')
  await page.screenshot({ path: 'test-results/workbench/feedback.png' })
  await button('Submit feedback').click()
  await expect(details).toContainText('Thanks for your feedback!')
  const rated = (await items())[0]
  assert.equal(rated.feedback, undefined)
  const currentFeedback = async () => (await library.rating(rated.id))?.feedback
  const feedback = await currentFeedback()
  assert.equal(feedback.stars, 3)
  assert.deepEqual(feedback.topics, ['Left hand', 'Right hand', 'Hand balance'])
  assert.equal(feedback.comment, 'The bass jumps too far.')
  assert.equal(feedback.allowTraining, false)
  assert.equal(feedback.consentVersion, 1)
  assert.ok(feedback.updatedAt > 0)
  const postRating = (revision, stars, owner = user.id) =>
    api.post(origin + '/api/library', {
      headers: { origin, 'x-piano-user': owner },
      data: { action: 'feedback', id: rated.id, revision, feedback: { stars, comment: '', topics: [], allowTraining: true } },
    })
  assert.equal((await postRating(rated.revision, 6)).status(), 400)
  assert.equal((await postRating(rated.revision, 2, 'other')).status(), 401)
  assert.equal((await postRating(crypto.randomUUID(), 4)).status(), 409)
  assert.deepEqual(await currentFeedback(), feedback)
  await page.reload()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 375, height: 740 })
  await button('Edit feedback').click()
  await expect(ratingDialog.getByRole('textbox')).toHaveValue(feedback.comment)
  await permission.check()
  await ratingDialog.getByRole('button', { name: 'Rate 4 out of 5 stars' }).click()
  await page.screenshot({ path: 'test-results/workbench/feedback-mobile.png' })
  await button('Save changes').click()
  await expect(ratingDialog).toHaveCount(0)
  assert.equal((await currentFeedback()).allowTraining, true)
  assert.equal((await currentFeedback()).stars, 4)
  await button('Edit feedback').click()
  await permission.uncheck()
  await button('Save changes').click()
  await expect(ratingDialog).toHaveCount(0)
  assert.equal((await currentFeedback()).allowTraining, false)
  await button('Edit feedback').click()
  await button('Remove feedback').click()
  await expect(details).toContainText('Feedback removed.')
  assert.equal(await currentFeedback(), undefined)
  await page.setViewportSize(viewport)
  const reservedCents = () => {
    const entry = [...mock.rows.values()].find((row) => row.pk.S.startsWith('budget#'))
    return Number(entry.data.M.reservedCents.N)
  }
  assert.equal(reservedCents(), 13)
  const [pdf] = await Promise.all([page.waitForEvent('download'), button('PDF').click()])
  assert.equal((await readFile(await pdf.path())).subarray(0, 4).toString(), '%PDF')
  assert.equal(audio(), undefined)
  await page.goto(origin + '/transcribe')
  await expect(button('Choose a file')).toBeVisible()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'Discard.mp3', mimeType: 'audio/mpeg', buffer: bytes })
  await button('Discard draft').click()
  await expect(button('Choose a file')).toBeVisible()
  await page.reload()
  await expect(button('Choose a file')).toBeVisible()
  // Reusing paid audio opens the existing private score without a second checkout.
  await page.locator('input[type=file]').setInputFiles({
    name: 'Renamed.mp3',
    mimeType: 'audio/mpeg',
    buffer: bytes,
  })
  await expect(button('Create sheet music')).toBeDisabled()
  await page.getByRole('radio', { name: 'I’m not sure' }).check()
  await button('Create sheet music').click()
  await expect(page).toHaveURL(scoreURL)
  await expect(details).toContainText('Adaptive')
  await expect(page.locator('dialog')).toHaveCount(0)
  assert.equal(checkout.sessions.size, 1)
  // Simulate a recording archived before the upload option was retired.
  const legacyId = (await items())[0].id
  const legacy = await library.recording(legacyId, 'mp3', bytes.length)
  const uploaded = await fetch(legacy.url, {
    method: 'PUT',
    headers: { 'content-type': 'audio/mpeg', 'if-none-match': '*' },
    body: bytes,
  })
  assert.equal(uploaded.status, 200)
  await library.recording(legacyId, 'mp3')
  await page.goto(origin + '/library')
  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.locator('.record')).toContainText('My test')
  const card = page.locator('.personal article')
  await expect(card.locator('.record-preview img')).toBeVisible({ timeout: 15000 })
  await expect(card).toContainText(/Beginner|Intermediate|Advanced/)
  await expect(card).toContainText('Original audio')
  await expect(card).toContainText('GPT transcription')
  await page.locator('.record').click()
  await expect(page).toHaveURL(origin + '/library/' + (await items())[0].id)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Score viewer' }).locator('img').first()).toBeVisible({
    timeout: 15000,
  })
  await expect(page.locator('aside[aria-label="Score details"]')).toContainText('3/8')
  await expect(page.locator('.info')).toContainText('GPT transcription')
  await expect(page.locator('.original')).toHaveText(/Original recording/)
  const signed = await api.post(origin + '/api/library', {
    headers: { origin, 'x-piano-user': user.id },
    data: { action: 'download', id: (await items())[0].id },
  })
  const download = (await signed.json()).url
  assert.ok(new URL(download).searchParams.has('X-Amz-Signature'))
  assert.deepEqual(Buffer.from(await (await fetch(download)).arrayBuffer()), bytes)
  const originalId = (await items())[0].id
  assert.equal(originalId, checkout.sessions.get('cs_test_0').metadata.order)
  const originalScore = (await library.get(originalId)).score
  assert.equal(originalScore.adaptive, true)
  assert.equal(originalScore.recordingType, 'mix')
  assert.equal(originalScore.style, undefined)
  assert.equal(originalScore.bpm, 96)
  assert.equal(originalScore.notes[0].staff, 2)
  assert.equal(originalScore.notes.length, 4)
  assert.equal(originalScore.layout, 'Standard')
  assert.equal(originalScore.composer, 'Test pianist')
  const exportsFor = (id) => [...mock.objects.keys()].filter((path) => path.includes('/exports/' + id + '/'))
  assert.equal(exportsFor(originalId).length, 3)
  assert.equal((await library.get(originalId)).generatedBy, user.id)
  assert.equal(
    (
      await api.post(origin + '/api/library', {
        headers: { origin, 'x-piano-user': user.id },
        data: {
          action: 'save',
          item: { id: crypto.randomUUID(), created: Date.now(), score: originalScore },
        },
      })
    ).status(),
    402,
  )
  for (const action of ['save', 'import']) {
    const response = await api.post(origin + '/api/library', {
      headers: { origin, 'x-piano-user': user.id },
      data: {
        action,
        item: {
          id: originalId,
          created: Date.now(),
          score: { ...originalScore, level: originalScore.level === 'Beginner' ? 'Advanced' : 'Beginner' },
        },
      },
    })
    assert.equal(response.status(), 409)
  }
  assert.deepEqual((await library.get(originalId)).score, originalScore)
  console.log('Transcription purchase, cancel, resume, ownership and all three exports verified')
  await button('Edit MusicXML').click()
  await expect(page).toHaveURL(origin + '/editor?score=' + originalId)
  await expect(page.locator('.chosen .notehead').first()).toBeAttached({ timeout: 15000 })
  await page.getByLabel('Score title').fill('Edited version')
  await button('Remove note').click()
  await expect(button('Save a copy')).toBeEnabled()
  assert.equal((await items()).length, 1)
  await button('Save a copy').click()
  await expect.poll(async () => (await items()).length).toBe(2)
  const copy = await library.get((await items()).find((item) => item.id !== originalId).id)
  await expect(page).toHaveURL(origin + '/library/' + copy.id)
  await expect(page.getByRole('heading', { name: 'Edited version' })).toBeVisible()
  await expect(star).toHaveCount(0)
  assert.equal(await library.rating(copy.id), undefined)
  assert.equal(copy.score.title, 'Edited version')
  assert(copy.score.notes.length < originalScore.notes.length)
  assert.equal(copy.audioExt, undefined)
  assert.equal(reservedCents(), 13)
  await button('Delete transcription').click()
  await button('Delete').click()
  await expect.poll(async () => (await items()).length).toBe(1)
  assert.deepEqual((await library.get(originalId)).score, originalScore)
  assert.deepEqual(bytes, audio())
  await page.locator('.record').click()
  await expect(page.locator('.original')).toHaveText(/Original recording/)
  console.log('MusicXML draft stayed local until save and preserved the original score and audio')
  await button('Delete transcription').click()
  await button('Delete').click()
  await expect.poll(async () => (await items()).length).toBe(0)
  await expect.poll(audio).toBeUndefined()
  await page.getByRole('link', { name: 'Upload audio', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'Fallback.mp3',
    mimeType: 'audio/mpeg',
    buffer: bytes,
  })
  await sendAudio.check()
  await page.getByRole('radio', { name: 'One instrument' }).check()
  await expect(levelPicker).toHaveCount(0)
  await button('Create sheet music').click()
  if (queue) {
    await expect(page.locator('main')).toContainText('Queued for review', {
      timeout: 40000,
    })
    await queue.deliver(user.id)
  }
  await expect(page).toHaveURL(scoreURL, { timeout: 45000 })
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(page.locator('aside[aria-label="Score details"]')).toContainText('4/4')
  await expect(page.locator('.info')).toContainText('Cloud review unavailable')
  await expect(page.getByLabel('Score settings')).toContainText('Adaptive')
  await expect(star).toBeVisible()
  const fallback = await library.get(originalId)
  assert.equal(fallback.score.adaptive, true)
  assert.ok(playingLevels.includes(fallback.score.level))
  assert.equal(reservedCents(), 13)
  const [localPdf] = await Promise.all([page.waitForEvent('download'), button('PDF').click()])
  assert.equal((await readFile(await localPdf.path())).subarray(0, 4).toString(), '%PDF')
  await button('Delete transcription').click()
  await button('Delete').click()
  await expect.poll(async () => (await items()).length).toBe(0)
  await expect.poll(audio).toBeUndefined()
  console.log('Opt-in OpenAI review with a local fixture, PDF export and offline fallback passed')
  await expect.poll(() => exportsFor(originalId).length).toBe(0)
  assert.equal(checkout.sessions.size, 1, 'same recording reused its payment')
  console.log('Private upload, reload, retrieval, favorites and deletion passed')
  // A failed browser detector must not prevent a paid specialist request.
  const modelRoute = '**/api/transcribe/*/model.json'
  await page.route(modelRoute, (route) => route.abort())
  await page.goto(origin + '/transcribe')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'Recovery.mp3', mimeType: 'audio/mpeg', buffer: bytes })
  await page.getByRole('radio', { name: 'One instrument' }).check()
  await expect(levelPicker).toHaveCount(0)
  await sendAudio.check()
  await method('Solo piano').check()
  await expect(page.getByRole('checkbox', { name: /uncertain passage/ })).not.toBeChecked()
  await button('Create sheet music').click()
  if (queue) {
    await expect(page.locator('main')).toContainText('Waiting to transcribe', {
      timeout: 40000,
    })
    await expect(page.locator('main')).toContainText('about 2 minutes')
    await expect(page.locator('main [aria-current=step]')).toContainText('Detecting notes')
    await page.evaluate(() => {
      const state = history.state
      history.replaceState(
        {
          ...state,
          generation: {
            ...state.generation,
            opened: Date.now() - 185000,
            started: Date.now() - 180000,
          },
        },
        '',
      )
    })
    await page.reload({ waitUntil: 'networkidle' })
    await expect(page.locator('main')).toContainText('My Library will update when your score is ready')
    await expect(page.locator('main')).not.toContainText('longer than expected')
    await expect(page.getByRole('timer')).toContainText('Elapsed 3:')
    assert.equal(await library.get(originalId), undefined)
    assert.equal((await items())[0].awaitingScore, true)
    await queue.deliver(user.id, 2)
  }
  await expect(page).toHaveURL(scoreURL, { timeout: 45000 })
  await expect(page.locator('.info')).toContainText('Piano model')
  const recovered = await library.get(originalId)
  assert.equal(recovered.review, 'specialist')
  assert.equal(recovered.score.adaptive, true)
  assert.ok(playingLevels.includes(recovered.score.level))
  assert.equal(reservedCents(), 13)
  assert.equal(checkout.sessions.size, 1)
  await page.unroute(modelRoute)
  await button('Delete transcription').click()
  await button('Delete').click()
  await expect.poll(async () => (await items()).length).toBe(0)
  console.log('Recovery without browser notes, repeat payment or OpenAI access passed')
  if (!queued) {
    const longClip = await renderMp3(
      {
        ...source,
        notes: source.notes.map(([s, p, l, v]) => ({
          start: s / 8,
          pitch: p,
          duration: l / 8,
          velocity: v / 127,
        })),
      },
      85,
    )
    await verifyTranscription(page, Buffer.from(await longClip.arrayBuffer()), payIfNeeded)
  }
  const hook = async (type, object, invalid = false) => {
    const payload = JSON.stringify({
      id: 'evt_test_' + type,
      type,
      livemode: false,
      data: { object },
    })
    const signature = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: invalid ? 'wrong' : secret,
    })
    return (
      await api.post(origin + '/api/webhooks/stripe', {
        data: payload,
        headers: {
          'stripe-signature': signature,
          'Content-Type': 'application/json',
        },
      })
    ).status()
  }
  const complete = 'checkout.session.completed'
  const paid = checkout.sessions.get('cs_test_0')
  assert.equal(await hook(complete, paid), 200)
  assert.equal((await model(originalId)).status(), 200)
  assert.equal(
    await hook('charge.refunded', {
      metadata: paid.metadata,
      refunded: true,
      currency: 'usd',
      amount_refunded: 499,
      payment_intent: paid.payment_intent,
    }),
    200,
  )
  assert.equal(await hook(complete, paid), 200)
  assert.equal((await model(originalId)).status(), 403)
  assert.equal(await hook(complete, session, true), 400)
  assert.equal(await hook(complete, { ...session, amount_total: 1 }), 500)
  assert.deepEqual(await purchased(user.id, false), [])
  assert.equal(await hook(complete, session), 200)
  assert.equal(await hook(complete, session), 200)
  assert.deepEqual((await getStore()).owned, [order.piece])
  assert.equal((await api.get(origin + '/api/scores/' + order.piece)).status(), 200)
  assert.equal(
    await hook('charge.refunded', {
      metadata: session.metadata,
      refunded: true,
      currency: 'usd',
      amount_refunded: 499,
      payment_intent: 'pi_test',
    }),
    200,
  )
  assert.equal(await hook(complete, session), 200)
  assert.equal((await api.get(origin + '/api/scores/' + order.piece)).status(), 403)
  console.log('Stripe signatures, amount, replay, purchase access and full refund passed')
  const singlePurchases = checkout.sessions.size
  assert.equal(
    (await api.get(origin + '/api/membership', { headers: { 'x-piano-user': 'another-user' } })).status(),
    401,
  )
  assert.equal((await transcribe({ digest: 'a'.repeat(64), usePlan: true })).status(), 409)
  await page.goto(origin + '/pricing')
  const subscribe = button('Subscribe for $14.99 / month')
  await expect(subscribe).toBeVisible()
  await page.screenshot({ path: 'test-results/workbench/pricing.png', fullPage: true })
  await page.setViewportSize({ width: 375, height: 1500 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await page.screenshot({ path: 'test-results/workbench/pricing-mobile.png', fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await subscribe.click()
  await page.getByText('Subscribe in test mode').click()
  await expect(page.getByText('4 of 4 recordings left')).toBeVisible()
  assert.equal(await hook('invoice.paid', { customer: 'cus_plan' }), 200)
  await page.getByRole('link', { name: 'Use my plan' }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'Monthly.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.concat([bytes, Buffer.alloc(8)]),
  })
  await page.getByRole('radio', { name: 'One instrument' }).check()
  await expect(levelPicker).toHaveCount(0)
  await button('Create sheet music').click()
  await expect(page.getByText('Playing level', { exact: true })).toHaveCount(0)
  await button('Use 1 recording').click()
  await page.waitForURL(/\/library\/[a-f0-9-]+/, { timeout: 40000 })
  await page.goto(origin + '/pricing')
  await expect(page.getByText('3 of 4 recordings left')).toBeVisible()
  assert.equal(await hook('invoice.paid', { customer: 'cus_plan' }), 200)
  for (const digit of ['1', '2', '3']) {
    const granted = await transcribe({ digest: digit.repeat(64), usePlan: true })
    assert.equal((await granted.json()).monthly, true)
  }
  assert.equal((await transcribe({ digest: '4'.repeat(64), usePlan: true })).status(), 409)
  assert.deepEqual(await (await transcribe({ digest: '4'.repeat(64) })).json(), { paymentRequired: true })
  await page.reload()
  await expect(page.getByText('0 of 4 recordings left')).toBeVisible()
  await button('Manage subscription').click()
  await page.waitForURL('**/pricing?portal=1')
  assert.equal(checkout.sessions.size, singlePurchases)
  console.log('Monthly checkout, recording use and Stripe portal passed')
  await button('Your account').click()
  await button('Sign out').click()
  await expect(button('Sign in')).toBeEnabled()
  assert.equal((await getStore()).user, null)
  assert.deepEqual(errors, [])
  console.log('Sign out passed')
} finally {
  await browser.close()
  server.kill()
  checkout.close()
  queue?.close()
  mock.close()
}
