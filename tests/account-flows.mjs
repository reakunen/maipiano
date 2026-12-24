// Run against a fresh production build. These HTTP stand-ins are test processes only.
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
import { readFile } from 'node:fs/promises'

const mock = await fixture()
const password = randomBytes(48).toString('hex')
const user = {
  id: createHash('sha256').update('google:test-player').digest('hex'),
  email: 'player@example.test',
}
const library = collection(user.id)
const items = async () => (await library.list(0)).items
const audio = () => [...mock.objects.values()].find((item) => item.type === 'audio/mpeg')?.body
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
  metadata: { app: 'mypiano', user: user.id, order: order.id, piece: order.piece },
  payment_intent: 'pi_test',
  status: 'complete',
  payment_status: 'paid',
  livemode: false,
}
await changeOrders(user.id, false, (orders) => orders.push(order))
const port = Number(process.env.PIANO_TEST_PORT || 3199)
const origin = 'http://127.0.0.1:' + port
const secret = 'whsec_local_integration_test'
const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      STORE_ORIGIN: origin,
      FIREBASE_PROJECT_ID: 'demo-maipiano',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIREBASE_WEB_API_KEY: 'fixture-api-key',
      FIREBASE_APP_ID: '1:111111111:web:fixture',
      SESSION_SECRET: password,
      STRIPE_SECRET_KEY: 'sk_test_local',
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
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(origin, { waitUntil: 'networkidle' })
  const api = page.request
  const getStore = async () => await (await api.get(origin + '/api/store')).json()
  assert.equal((await getStore()).user, null)
  assert.equal((await api.get(origin + '/api/library')).status(), 401)
  assert.equal(
    (await api.post(origin + '/api/checkout', { headers: { origin }, data: { id: order.piece } })).status(),
    401,
  )
  await button('Sign in').click()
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
          id_token: JSON.stringify({ sub: 'test-player', email: user.email, email_verified: true }),
        }).toString(),
        returnSecureToken: true,
      },
    },
  )
  assert.ok(fixture.ok())
  const { idToken } = await fixture.json()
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
  const loginResponse = page.waitForResponse((r) => r.url() === origin + '/auth/login', { timeout: 20000 })
  const pending = page.waitForEvent('popup')
  await button('Continue with Google').click()
  const popup = await pending
  await popup.getByText(user.email, { exact: false }).first().click({ timeout: 5000 })
  assert.equal((await loginResponse).status(), 200)
  await page.waitForURL((url) => url.hash === '#library', { timeout: 20000 })
  await expect(page.locator('.identity')).toContainText(user.email)
  assert.equal((await getStore()).user.id, user.id)
  assert.equal(
    (await api.get(origin + '/api/library', { headers: { 'x-piano-user': crypto.randomUUID() } })).status(),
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
  await page.locator('nav [href="#home"]').click()
  await button('Save to favorites: Clair de Lune').click()
  await expect.poll(async () => (await library.list(0)).favorites.length).toBe(1)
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
  await button('Upload audio').click()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'My test.mp3', mimeType: 'audio/mpeg', buffer: bytes })
  await page.locator('input[type=checkbox]').check()
  await button('Create sheet music').click()
  await expect.poll(async () => (await items())[0]?.audioExt, { timeout: 40000 }).toBe('mp3')
  assert.deepEqual(bytes, audio())
  await page.goto(origin + '/#library')
  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.locator('.record')).toContainText('My test')
  await page.locator('.record').click()
  await expect(page.locator('.original')).toHaveText(/Original recording/)
  const signed = await api.post(origin + '/api/library', {
    headers: { origin, 'x-piano-user': user.id },
    data: { action: 'download', id: (await items())[0].id },
  })
  const download = (await signed.json()).url
  assert.ok(new URL(download).searchParams.has('X-Amz-Signature'))
  assert.deepEqual(Buffer.from(await (await fetch(download)).arrayBuffer()), bytes)
  await button('Delete transcription').click()
  await button('Delete').click()
  await expect.poll(async () => (await items()).length).toBe(0)
  await expect.poll(audio).toBeUndefined()
  console.log('Private upload, reload, retrieval, favorites and deletion passed')
  const hook = async (type, object, invalid = false) => {
    const payload = JSON.stringify({ id: 'evt_test_' + type, type, livemode: false, data: { object } })
    const signature = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: invalid ? 'wrong' : secret,
    })
    return (
      await api.post(origin + '/api/webhooks/stripe', {
        data: payload,
        headers: { 'stripe-signature': signature, 'Content-Type': 'application/json' },
      })
    ).status()
  }
  const complete = 'checkout.session.completed'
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
  await button('Your account').click()
  await button('Sign out').click()
  await expect(button('Sign in')).toBeEnabled()
  assert.equal((await getStore()).user, null)
  assert.deepEqual(errors, [])
  console.log('Sign out passed')
} finally {
  await browser.close()
  server.kill()
  mock.close()
}
