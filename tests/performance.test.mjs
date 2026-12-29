import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inferMeter, quantize } from '../lib/quantize.ts'
import { readPerformance, scorePerformance } from '../lib/performance.ts'
import { applyCorrections, passage, safeRevision } from '../lib/passage.ts'
import { sampleRate } from '../lib/notation.ts'
const note = (start, pitch, source = 'piano', confidence = 0.8) => ({
  start,
  pitch,
  duration: 0.3,
  velocity: 0.7,
  source,
  confidence,
})
const events = (...notes) => ({ notes, beats: [], version: 1, pedals: [] })
test('use triple accents only when sustained and preserve the source while following expressive beats', () => {
  const notes = Array.from({ length: 12 }, (_, i) => ({ ...note(i, 60), velocity: i % 3 ? 0.42 : 0.78 }))
  assert.equal(inferMeter(notes), 3)
  assert.equal(inferMeter(notes.slice(0, 9)), 4)
  const beats = [0, 0.5, 1.1, 1.5, 2]
  const times = beats.map((t) => note(t, 60))
  const original = structuredClone(times)
  assert.deepEqual(
    quantize(times, undefined, beats).notes.map((n) => n.start),
    [0, 1, 2, 3, 4],
  )
  assert.deepEqual(times, original)
})
test('reject invalid timing, keys and out-of-bounds pedal or beat events', () => {
  const p = events(note(0, 65))
  for (const bad of [
    events(note(1, 60)),
    events(note(0, 130)),
    { ...p, pedals: [[0.3, 1.5]] },
    { ...p, beats: [0.3, 0.2] },
  ])
    assert.throws(() => readPerformance(bad, 1))
})
test('a vocal lead and bass take priority over a higher accompaniment', () => {
  const p = events(note(0, 77, 'harmony'), note(0.01, 64, 'lead'), note(0.02, 42, 'bass'))
  const score = scorePerformance({ title: 'Fixture', composer: '' }, p, true)
  assert.deepEqual(
    score.notes.map((n) => [n.pitch, n.staff]),
    [
      [42, 2],
      [64, 1],
    ],
  )
})
test('only a bounded uncertain passage is editable, with stable event IDs', () => {
  const p = events(note(9.3, 42, 'piano', 0.45), note(10.2, 54, 'piano', 0.2), note(10.2, 60), note(21, 62))
  const pcm = new ArrayBuffer(30 * sampleRate * 2)
  const window = passage(p, pcm)
  assert.equal(window.clip.byteLength, 12 * sampleRate * 2)
  assert.deepEqual([...window.eligible], [1])
  assert.equal(window.rows[0][4], 0)
  for (const edits of [
    [[0, 43]],
    [[1, 60]],
    [
      [1, 55],
      [1, 57],
    ],
    [[1, 80]],
    [[2, 62]],
    [[3, 63]],
  ])
    assert.throws(() => applyCorrections(p, window.eligible, { edits }))
  assert.equal(applyCorrections(p, window.eligible, { edits: [[1, 56]] }).notes[1].pitch, 56)
  assert.equal(p.notes[1].pitch, 54)
  assert.equal(passage(events(note(0, 65)), pcm), undefined)
})

test('review must preserve hand assignments, timing and reachable spans', () => {
  const original = { bpm: 100, beats: 4, notes: [note(0, 62), note(0, 72)] }
  const edit = (pitch, start = 0) => ({ ...original, notes: [original.notes[0], note(start, pitch)] })
  assert.ok(safeRevision(original, edit(74)))
  assert.ok(!safeRevision(original, edit(75)))
  assert.ok(!safeRevision(original, edit(72, 1)))
  assert.ok(!safeRevision(original, edit(56)))
})

test('private inference passes only the job key and audio format with a single attempt', async (t) => {
  const { LambdaClient } = await import('@aws-sdk/client-lambda')
  const { infer } = await import('../lib/specialist.ts')
  const prior = process.env.PIANO_MODEL_ARN
  t.after(() => {
    if (prior === undefined) delete process.env.PIANO_MODEL_ARN
    else process.env.PIANO_MODEL_ARN = prior
  })
  process.env.PIANO_MODEL_ARN = 'fixture'
  const key = 'reviews/' + 'a'.repeat(64) + '/' + crypto.randomUUID() + '/audio.pcm'
  const pcm = new ArrayBuffer(44100 * 4)
  const result = events(note(0.25, 60))
  const mock = t.mock.method(LambdaClient.prototype, 'send', async function (command) {
    assert.equal(await this.config.maxAttempts(), 1)
    assert.equal(command.input.FunctionName, 'fixture')
    assert.equal(command.input.InvocationType, 'RequestResponse')
    assert.deepEqual(JSON.parse(Buffer.from(command.input.Payload).toString()), {
      key,
      size: pcm.byteLength,
      offset: 0,
      length: pcm.byteLength,
      route: 'piano',
      channels: 2,
    })
    return { StatusCode: 200, Payload: Buffer.from(JSON.stringify(result)) }
  })
  await assert.rejects(infer(pcm, 'piano', 44100, 2), /Missing job/)
  assert.deepEqual(await infer(pcm, 'piano', 44100, 2, key), result)
  mock.mock.mockImplementation(async () => ({ FunctionError: 'Unhandled', StatusCode: 200 }))
  await assert.rejects(infer(pcm, 'piano', 44100, 2, key), /invocation failed/)
  assert.equal(mock.mock.callCount(), 2)

  const bytes = 44100 * 4
  let active = 0,
    peak = 0
  mock.mock.mockImplementation(async (command) => {
    const { offset, length, size } = JSON.parse(Buffer.from(command.input.Payload).toString())
    assert.equal(size, 100 * bytes)
    assert.ok(length <= 30 * bytes && offset + length <= size)
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setImmediate(resolve))
    active--
    const beats = [0, 25, 50, 75, 99]
      .map((t) => t - offset / bytes)
      .filter((t) => t >= 0 && t < length / bytes)
    const section = {
      ...events(...beats.map((t) => note(t, 60))),
      beats,
      pedals: beats.map((t) => [t, t + 0.5]),
    }
    return { StatusCode: 200, Payload: Buffer.from(JSON.stringify(section)) }
  })
  const joined = await infer(new ArrayBuffer(100 * bytes), 'arrange', 44100, 2, key)
  assert.equal(peak, 3)
  assert.deepEqual(joined.beats, [0, 25, 50, 75, 99])
  assert.deepEqual(
    joined.notes.map((n) => n.start),
    joined.beats,
  )
  assert.deepEqual(
    joined.pedals,
    joined.beats.map((t) => [t, t + 0.5]),
  )
})
