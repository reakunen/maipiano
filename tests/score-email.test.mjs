import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SESv2Client } from '@aws-sdk/client-sesv2'
import { fixture } from './s3-fixture.mjs'
import { collection } from '../lib/collection.ts'
import { scoreEmail, scoreRecipient, notifyScoreReady } from '../lib/score-email.ts'

const id = crypto.randomUUID()
const owner = 'a'.repeat(64)
const email = 'pianist@example.invalid'
const score = {
  title: 'Piano & Voice',
  composer: '',
  level: 'Intermediate',
  bpm: 98,
  beats: 4,
  notes: [{ pitch: 60, start: 0, duration: 1, velocity: 0.6 }],
}

test('score email has a private reader link in both versions and safely handles filenames', () => {
  const mail = scoreEmail(id, score)
  assert.equal(mail.subject, 'Your piano score is ready')
  assert.match(mail.html, /Piano &amp; Voice/)
  for (const version of [mail.text, mail.html]) {
    assert.ok(version.includes('https://www.maipiano.com/library/' + id))
    assert.match(version, /Intermediate/)
    assert.match(version, /98 BPM/)
    assert.doesNotMatch(version, /amazonaws|token=|Cloud processing/)
  }
  for (const title of ['<a href="https://bad.invalid">click</a>', 'bad.invalid']) {
    const unsafe = scoreEmail(id, { ...score, title }, true)
    assert.doesNotMatch(unsafe.html + unsafe.text, /bad.invalid/)
    assert.match(unsafe.text, /saved the score made in your browser/)
  }
  assert.throws(() => scoreEmail('../public', score))
})

test('test billing, previews and disabled environments cannot request delivery', () => {
  Object.assign(process.env, {
    STORE_ORIGIN: 'https://www.maipiano.com',
    VERCEL_ENV: 'production',
    STRIPE_SECRET_KEY: 'sk_test_fixture',
    SCORE_READY_EMAILS: '1',
  })
  assert.equal(scoreRecipient(email), undefined)
  process.env.STRIPE_SECRET_KEY = 'sk_live_fixture'
  assert.equal(scoreRecipient(email), email)
  assert.equal(scoreRecipient(email + '\r\nBcc: another@example.invalid'), undefined)
  process.env.VERCEL_ENV = 'preview'
  assert.equal(scoreRecipient(email), undefined)
  delete process.env.VERCEL_ENV
  delete process.env.STRIPE_SECRET_KEY
  delete process.env.SCORE_READY_EMAILS
  assert.equal(scoreRecipient(email), undefined)
})

test('send once after a saved result, keep job contact private and leave published scores intact on provider errors', async (t) => {
  const s3 = await fixture()
  t.after(() => s3.close())
  const library = collection(owner)
  process.env.SCORE_READY_EMAILS = '1'
  const ses = t.mock.method(SESv2Client.prototype, 'send', async () => ({ MessageId: 'fixture' }))
  const sent = []
  const send = async (to, mail) => sent.push({ to, mail })
  const notify = () => notifyScoreReady(owner, id, email, send)
  await notify()
  await library.save({ id, score, created: Date.now() })
  const job = await library.prepare(id)
  await library.transition(job, 'uploading', 'queued', email)
  assert.equal((await library.jobEntry(job)).recipient, email)
  assert.ok(!JSON.stringify(await library.list(0)).includes(email))
  await notify()
  await library.transition(job, 'queued', 'processing')
  await notify()
  assert.equal(sent.length, 0)
  await library.transition(job, 'processing', 'unavailable')
  await Promise.all([notify(), notify()])
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, email)
  assert.match(sent[0].mail.text, /Cloud processing/)
  assert.ok(!JSON.stringify(await library.list(0)).includes('noticeClaimed'))
  const local = crypto.randomUUID()
  await library.save({ id: local, score, created: Date.now() })
  let attempts = 0
  const fail = async () => {
    attempts++
    throw new Error('Timeout')
  }
  await notifyScoreReady(owner, local, email, fail)
  await notifyScoreReady(owner, local, email, fail)
  assert.equal(attempts, 1)
  assert.equal((await library.get(local)).score.title, score.title)
  await library.remove(local)
  await notifyScoreReady(owner, local, email, send)
  assert.equal(sent.length, 1)

  const success = crypto.randomUUID()
  const item = { id: success, score, created: Date.now() }
  await library.save(item)
  const review = await library.prepare(success)
  await library.transition(review, 'uploading', 'queued', email)
  await library.transition(review, 'queued', 'processing')
  const entry = await library.jobEntry(review)
  const completed = { ...item, score: { ...score, bpm: 125 } }
  assert.equal(await library.completeReview(review, completed, 'specialist'), true)
  await notifyScoreReady(owner, success, entry.recipient)
  await notifyScoreReady(owner, success, entry.recipient)
  assert.equal(ses.mock.callCount(), 1)
  const { Destination, Content } = ses.mock.calls[0].arguments[0].input
  assert.deepEqual(Destination, { ToAddresses: [email] })
  assert.match(Content.Simple.Body.Text.Data, /125 BPM/)
  assert.ok(Content.Simple.Body.Html.Data.includes('/library/' + success))
  assert.equal(await library.jobEntry(review), undefined)
})
