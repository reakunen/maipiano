import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './s3-fixture.mjs'
import { collection } from '../lib/collection.ts'
import { sampleRate } from '../lib/notation.ts'
import { reviewCents } from '../lib/review-budget.ts'
import { existingAudio, reviewAudioKey, signAudio } from '../lib/storage.ts'
const { handler } =
  process.env.TEST_WORKER_BUNDLE === '1'
    ? await import('../dist/background/index.mjs')
    : await import('../worker/review.ts')

const owner = 'a'.repeat(64)
const id = crypto.randomUUID()
const item = {
  id,
  created: Date.now(),
  score: {
    title: 'Private fixture',
    composer: '',
    level: 'Intermediate',
    bpm: 90,
    beats: 4,
    fifths: 0,
    notes: [{ pitch: 60, start: 1, duration: 2, velocity: 0.5 }],
  },
}
const library = collection(owner)
const bytesPerSecond = sampleRate * 2
const localFetch = globalThis.fetch
let s3, provider

function success() {
  const text = JSON.stringify({
    meter: '3/8',
    bpm: 96,
    fifths: -2,
    pickup: false,
    notes: [
      [0, 8, 53, 75, 2],
      [0, 4, 65, 99, 1],
    ],
  })
  return Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
  })
}

before(async () => {
  process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS = 'false'
  s3 = await fixture()
  process.env.OPENAI_API_KEY = 'fixture-openai'
})
after(() => s3.close())
beforeEach((t) => {
  s3.objects.clear()
  s3.rows.clear()
  process.env.OPENAI_MONTHLY_BUDGET_USD = '3'
  provider = t.mock.method(globalThis, 'fetch', async () => success())
})

async function queue(user = owner, bytes = bytesPerSecond) {
  const account = collection(user)
  await account.save(item)
  const job = await account.prepare(id)
  const key = reviewAudioKey(user, job)
  const url = await signAudio(key, 'pcm', bytes)
  assert.equal(new URL(url).origin, process.env.AWS_ENDPOINT_URL_S3)
  const response = await localFetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'audio/pcm', 'if-none-match': '*' },
    body: Buffer.alloc(bytes),
    redirect: 'error',
  })
  assert.equal(response.status, 200)
  assert.equal(await account.transition(job, 'uploading', 'queued'), true)
  return { job, key }
}

function deliver(job, user = owner) {
  return handler({ Records: [{ body: JSON.stringify({ owner: user, job }) }] })
}

function reserved() {
  let cents = 0
  for (const [key, value] of s3.rows) {
    if (key.startsWith('budget#')) cents += Number(value.data.M.reservedCents.N)
  }
  return cents
}

test('a two-minute direct upload survives concurrent delivery and an eight-minute review', async (t) => {
  const bytes = 120 * bytesPerSecond
  assert(bytes > 4.5 * 1024 * 1024)
  const { job, key } = await queue(owner, bytes)
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  provider.mock.mockImplementationOnce(async () => {
    started.resolve()
    await finish.promise
    return success()
  })
  const concurrent = Promise.all([deliver(job), deliver(job)])
  try {
    await Promise.race([started.promise, concurrent])
    assert.equal((await library.get(id)).review, 'processing')
    const later = Date.now() + 8 * 60_000
    t.mock.method(Date, 'now', () => later)
    await deliver(job)
    assert.equal(provider.mock.callCount(), 1)
  } finally {
    finish.resolve()
    await concurrent
  }
  assert.equal(await existingAudio(key, 'pcm'), 0)
  await deliver(job)
  assert.equal(provider.mock.callCount(), 1)
  assert.equal(reserved(), reviewCents(bytes))
  const [url, init] = provider.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/responses')
  const request = JSON.parse(init.body)
  assert.equal(request.store, false)
  assert(!init.body.includes(item.score.title))
  const audio = request.input[0].content[0]
  assert.equal(Buffer.from(audio.audio_url.split(',')[1], 'base64').length, bytes)

  const saved = await library.get(id)
  assert.equal(saved.review, 'hybrid')
  assert.equal(saved.detectedTempo, 96)
  assert.match(request.input[0].content[1].text, /\[8,16,60\]/)
  const archived = [...s3.objects.entries()].filter(([path]) => path.includes('/exports/'))
  assert.equal(archived.length, 3)
  assert.ok(archived.every(([, value]) => value.revision === saved.revision && value.generatedBy === owner))
  assert.ok(
    archived.find(([path]) => path.endsWith('.musicxml'))[1].body.includes('<beat-type>8</beat-type>'),
  )
  assert.deepEqual(saved.score, {
    ...item.score,
    bpm: 96,
    pickup: false,
    beats: 3,
    denominator: 8,
    fifths: -2,
    notes: [
      { pitch: 53, staff: 2, start: 0, duration: 1, velocity: 75 / 127 },
      { pitch: 65, staff: 1, start: 0, duration: 0.5, velocity: 99 / 127 },
    ],
  })
  const [summary] = (await library.list(0)).items
  assert.equal(summary.review, 'hybrid')
  assert.equal(summary.bpm, 96)
})

test('a storage read failure can retry before any claim or charge', async () => {
  const { job, key } = await queue()
  const path = [...s3.objects.keys()].find((path) => path.endsWith('/' + key))
  const original = s3.objects.get(path)
  assert(s3.objects.delete(path))
  await assert.rejects(deliver(job), { name: 'NoSuchKey' })
  assert.equal(provider.mock.callCount(), 0)
  assert.equal(reserved(), 0)
  assert.equal((await library.get(id)).review, 'queued')
  s3.objects.set(path, original)
  await deliver(job)
  assert.equal(provider.mock.callCount(), 1)
  assert.equal((await library.get(id)).review, 'hybrid')
  assert.equal(await existingAudio(key, 'pcm'), 0)
})

test('an expired claim keeps the local score and never resubmits uncertain work', async (t) => {
  const { job, key } = await queue()
  assert.equal(await library.transition(job, 'queued', 'processing'), true)
  const expired = Date.now() + 16 * 60_000
  t.mock.method(Date, 'now', () => expired)
  await deliver(job)
  assert.equal(provider.mock.callCount(), 0)
  const saved = await library.get(id)
  assert.equal(saved.review, 'unavailable')
  assert.deepEqual(saved.score, item.score)
  assert.equal(await existingAudio(key, 'pcm'), 0)
})

for (const action of ['edit', 'delete']) {
  test('a late review cannot undo a user action — ' + action, async () => {
    const { job, key } = await queue()
    const revision = { ...item, score: { ...item.score, title: 'New revision', bpm: 115 } }
    provider.mock.mockImplementationOnce(async () => {
      if (action === 'edit') await library.save(revision)
      else await library.remove(id)
      return success()
    })
    await deliver(job)
    assert.equal(await existingAudio(key, 'pcm'), 0)
    await deliver(job)
    assert.equal(provider.mock.callCount(), 1)
    const saved = await library.get(id)
    if (action === 'edit') assert.deepEqual(saved.score, revision.score)
    else assert.equal(saved, undefined)
    const files = [...s3.rows.keys()].filter((key) => key.startsWith('score#'))
    assert.equal(files.length, action === 'edit' ? 1 : 0)
    const exports = [...s3.objects.keys()].filter((key) => key.includes('/exports/'))
    assert.equal(exports.length, action === 'edit' ? 3 : 0)
  })
}

test('job IDs cannot cross accounts even when both accounts have the same score ID', async () => {
  const other = 'b'.repeat(64)
  const first = await queue()
  const second = await queue(other)
  await deliver(first.job, other)
  assert.equal(provider.mock.callCount(), 0)
  assert.equal(reserved(), 0)
  assert.equal((await library.get(id)).review, 'queued')
  assert.equal((await collection(other).get(id)).review, 'queued')
  assert.equal(await existingAudio(first.key, 'pcm'), bytesPerSecond)
  await deliver(first.job)
  assert.equal(provider.mock.callCount(), 1)
  assert.equal((await library.get(id)).review, 'hybrid')
  assert.equal((await collection(other).get(id)).review, 'queued')
  assert.equal(await existingAudio(second.key, 'pcm'), bytesPerSecond)
})

for (const failure of [
  'credit_balance_exhausted',
  'insufficient_quota',
  'rate_limit_exceeded',
  'timeout',
  'malformed',
  'budget',
]) {
  test('preserve local score and clean up temporary PCM — ' + failure, async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    const { job, key } = await queue()
    if (failure === 'budget') process.env.OPENAI_MONTHLY_BUDGET_USD = '0'
    provider.mock.mockImplementation(async () => {
      if (failure === 'timeout') throw new DOMException('Timed out', 'TimeoutError')
      if (failure === 'malformed') return Response.json({ status: 'completed', output: [] })
      return Response.json({ error: { code: failure, message: 'private diagnostic' } }, { status: 429 })
    })
    await deliver(job)
    assert.equal(await existingAudio(key, 'pcm'), 0)
    await deliver(job)
    assert.equal(provider.mock.callCount(), failure === 'budget' ? 0 : 1)
    const credits = failure === 'credit_balance_exhausted' || failure === 'insufficient_quota'
    assert.deepEqual(
      warn.mock.calls.map((call) => call.arguments),
      credits ? [['MAIPIANO_OPENAI_CREDITS_EXHAUSTED']] : [],
    )
    assert.equal(reserved(), ['timeout', 'malformed'].includes(failure) ? reviewCents(bytesPerSecond) : 0)
    const saved = await library.get(id)
    assert.equal(saved.review, 'unavailable')
    assert.deepEqual(saved.score, item.score)
    assert.equal((await library.list(0)).items[0].review, 'unavailable')
  })
}

test('an already adjusted score cannot be pushed outside the library tempo range', async () => {
  await library.save({ ...item, score: { ...item.score, bpm: 350 } })
  const job = await library.prepare(id)
  const key = reviewAudioKey(owner, job)
  const url = await signAudio(key, 'pcm', 2)
  assert.equal(new URL(url).origin, process.env.AWS_ENDPOINT_URL_S3)
  await localFetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'audio/pcm', 'if-none-match': '*' },
    body: Buffer.alloc(2),
  })
  await library.transition(job, 'uploading', 'queued')
  await deliver(job)
  assert.equal((await library.get(id)).review, 'unavailable')
  assert.equal((await library.get(id)).score.bpm, 350)
  assert.equal(provider.mock.callCount(), 0)
  assert.equal(reserved(), 0)
  assert.equal(await existingAudio(key, 'pcm'), 0)
})
