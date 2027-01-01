import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './s3-fixture.mjs'
import { changeOrders } from '../lib/orders.ts'
import { change, get } from '../lib/records.ts'
import { namespace } from '../lib/storage.ts'
import { collection } from '../lib/collection.ts'
import { sampleRate } from '../lib/notation.ts'
import { reviewCents } from '../lib/review-budget.ts'
import { existingAudio, reviewAudioKey, signAudio } from '../lib/storage.ts'
const { handler } =
  process.env.TEST_WORKER_BUNDLE === '1'
    ? await import('../dist/background/index.mjs')
    : await import('../worker/review.ts')

delete process.env.PIANO_MODEL_ARN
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

async function queue(user = owner, bytes = bytesPerSecond, options) {
  const account = collection(user)
  if (!options?.seed) await account.save(item)
  const job = await account.prepare(id, options)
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

const selected = { channels: 1, specialist: 'piano', gpt: false, live: false, size: 88200 }
const seed = { title: 'Recovered', level: 'Intermediate', composer: '' }
const performanceResponse = () =>
  Response.json({
    version: 1,
    beats: [],
    pedals: [],
    notes: [{ pitch: 60, duration: 0.4, start: 0.2, confidence: 0.4, velocity: 0.5, source: 'piano' }],
  })
async function specialistJob(t, opts, plan = false) {
  process.env.PIANO_INFERENCE_URL = 'http://127.0.0.1:8793'
  process.env.PIANO_INFERENCE_TOKEN = 'x'.repeat(32)
  t.after(() => {
    delete process.env.PIANO_INFERENCE_URL
    delete process.env.PIANO_INFERENCE_TOKEN
  })
  if (!plan)
    await changeOrders(owner, false, (orders) =>
      orders.push({ id, user_id: owner, piece: 'transcription-test', live: false, status: 'paid' }),
    )
  provider.mock.mockImplementation(async () => performanceResponse())
  return queue(owner, opts.size, opts)
}

test('a plan recovery publishes the score and consumes the same slot exactly once', async (t) => {
  const pk = 'membership#test#' + namespace(owner) + '#slots'
  await change(pk, (rows) => rows.set(id, { piece: 'transcription-test', id, until: Date.now() + 60000 }))
  const { job, key } = await specialistJob(t, { ...selected, seed }, true)
  assert.equal(await library.get(id), undefined)
  assert.equal((await library.list(0)).items[0].awaitingScore, true)
  await assert.rejects(library.prepare(id, { ...selected, seed }))
  await Promise.all([deliver(job), deliver(job)])
  const saved = await library.get(id)
  assert.equal(saved.review, 'specialist')
  assert.equal(saved.score.title, seed.title)
  assert.equal((await get(pk, id)).data.saved, true)
  assert.equal((await get(pk, id)).data.review, job)
  assert.equal(provider.mock.callCount(), 1)
  assert.equal(reserved(), 0)
  assert.equal(await existingAudio(key, 'pcm'), 0)
  await assert.rejects(library.prepare(id, selected))
})
test('a refund during inference prevents publication and allows a clean retry', async (t) => {
  const { job, key } = await specialistJob(t, { ...selected, seed })
  provider.mock.mockImplementationOnce(async () => {
    await changeOrders(owner, false, (orders) => {
      orders[0].status = 'refunded'
    })
    return performanceResponse()
  })
  await deliver(job)
  assert.equal(await existingAudio(key, 'pcm'), 0)
  assert.equal(await library.get(id), undefined)
  assert.equal((await library.list(0)).items[0].review, 'unavailable')
  assert.equal(await library.create(item), true)
})
test('an unentitled worker cannot send a recording for inference', async (t) => {
  const { job, key } = await specialistJob(t, selected)
  await changeOrders(owner, false, (orders) => {
    orders[0].status = 'refunded'
  })
  await deliver(job)
  assert.equal(provider.mock.callCount(), 0)
  assert.equal(await existingAudio(key, 'pcm'), 0)
  assert.deepEqual((await library.get(id)).score, item.score)
})
test('an optional GPT failure still publishes specialist notes', async (t) => {
  const { job } = await specialistJob(t, { ...selected, gpt: true })
  provider.mock.mockImplementation(async (url) =>
    new URL(url).hostname === 'api.openai.com' ? new Response(null, { status: 429 }) : performanceResponse(),
  )
  await deliver(job)
  assert.equal(provider.mock.callCount(), 2)
  assert.equal((await library.get(id)).review, 'specialist')
  assert.equal(reserved(), 0)
})

test('review only sends the uncertainty window and applies a validated pitch correction', async (t) => {
  const size = 30 * 44100 * 4
  const { job, key } = await specialistJob(t, { ...selected, channels: 2, size, gpt: true })
  const notes = [0.2, 12, 29].map((start, i) => ({
    pitch: 64,
    start,
    duration: 0.4,
    velocity: 0.7,
    source: 'piano',
    confidence: i === 1 ? 0.3 : 0.9,
  }))
  provider.mock.mockImplementation(async (url, init) => {
    if (new URL(url).pathname === '/piano') return Response.json({ version: 1, beats: [], pedals: [], notes })
    const text = JSON.stringify({ edits: [[1, 65]] })
    return Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    })
  })
  await deliver(job)
  assert.equal(provider.mock.callCount(), 2)
  const [url, request] = provider.mock.calls[1].arguments
  assert.equal(new URL(url).hostname, 'api.openai.com')
  const payload = JSON.parse(request.body)
  const [clip, context] = payload.input[0].content
  assert.equal(Buffer.from(clip.audio_url.split(',')[1], 'base64').length, 12 * bytesPerSecond)
  assert.deepEqual(JSON.parse(context.text), [[1, 3000, 400, 64, 1]])
  assert.equal(payload.store, false)
  assert.ok(!request.body.includes(item.score.title))
  const saved = await library.get(id)
  assert.equal(saved.review, 'assisted')
  assert.deepEqual(
    saved.score.notes.map((n) => n.pitch),
    [64, 65, 64],
  )
  assert.equal(reserved(), reviewCents(12 * bytesPerSecond))
  assert.equal(await existingAudio(key, 'pcm'), 0)
})

test('feedback stays with the owning account and completed revision only', async () => {
  const other = collection('b'.repeat(64))
  await library.create(item, 'save')
  await other.create(item, 'import')
  const { revision } = await library.rating(id)
  const feedback = { stars: 2, topics: ['Rhythm'], comment: 'Too fast', allowTraining: false }
  assert.equal(await other.rate(id, revision, feedback), false)
  assert.equal(await other.rate(id, (await other.get(id)).revision, feedback), false)
  const job = await library.prepare(id)
  assert.equal(await library.rating(id), undefined)
  assert.equal(await library.rate(id, revision, feedback), false)
  await library.transition(job, 'uploading', 'unavailable')
  assert.equal(await library.rate(id, revision, feedback), true)
  assert.equal((await library.get(id)).rating, undefined)
  assert.equal((await library.get(id, true)).rating.feedback.comment, 'Too fast')
  assert.equal((await library.list(0)).items[0].feedback, undefined)
  await library.remove(id)
  assert.equal(await library.rating(id), undefined)
  await library.create(item, 'save')
  assert.equal((await library.rating(id)).feedback, undefined)
  assert.equal(await library.rate(id, revision, feedback), false)
})

test('a paid Piano Cover recovery publishes once with no GPT charge or retained temporary audio', async (t) => {
  const size = 8 * 44100 * 2
  const { job, key } = await specialistJob(t, {
    ...selected,
    size,
    specialist: 'cover',
    seed: { title: 'Study', composer: '', recordingType: 'mix', adaptive: true, style: 'Original' },
  })
  const notes = []
  for (let t = 0; t < 8; t++) {
    const push = (source, pitch, start, duration) =>
      notes.push({ source, pitch, start, duration, confidence: 0.9, velocity: 0.75 })
    push('lead', 69, t, 0.5)
    push('lead', 72, t + 0.5, 0.5)
    push('bass', 41, t, 1)
    for (const pitch of [53, 57, 60]) push('harmony', pitch, t, 1)
  }
  provider.mock.mockImplementation(async (url) => {
    assert.equal(new URL(url).pathname, '/cover')
    return Response.json({
      version: 1,
      notes,
      beats: Array.from({ length: 16 }, (_, i) => i / 2),
      pedals: [],
    })
  })
  await deliver(job)
  await deliver(job)
  const saved = await library.get(id)
  assert.equal(saved.review, 'specialist')
  assert.equal(saved.score.arrangement, 'cover')
  assert.equal(saved.score.adaptive, true)
  assert.equal(saved.score.style, 'Original')
  assert.ok(saved.score.notes.some((n) => n.staff === 2 && n.pitch !== 41))
  assert.equal(provider.mock.callCount(), 1)
  assert.equal(reserved(), 0)
  assert.ok(!(await existingAudio(key, 'pcm')))
})
