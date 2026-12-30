import test from 'node:test'
import assert from 'node:assert/strict'
import { encodePCM, reviewMinutes } from '../lib/notation.ts'
import { analyzeAudio } from '../lib/openai-notation.ts'
import { musicXML } from '../lib/musicxml.ts'
import { hybridScore } from '../lib/hybrid-score.ts'
const draft = {
  title: 'Test',
  composer: '',
  beats: 4,
  bpm: 90,
  notes: [{ pitch: 60, start: 0, duration: 1, velocity: 0.8 }],
}
const valid = { meter: '4/4', fifths: 0, bpm: 120, pickup: false, notes: [[0, 4, 67, 92, 1]] }
const pcm = new ArrayBuffer(44100)

test('check-back estimates allow for parallel model sections and optional GPT review', () => {
  assert.equal(reviewMinutes(40), 1)
  assert.equal(reviewMinutes(40, 'piano'), 2)
  assert.equal(reviewMinutes(40, 'isolate'), 3)
  assert.equal(reviewMinutes(40, 'arrange', true), 4)
  assert.equal(reviewMinutes(84, 'arrange'), 3)
  assert.equal(reviewMinutes(85, 'arrange'), 5)
})

test('PCM matches the inline audio format and clamps samples', () => {
  const bytes = encodePCM(new Float32Array([-2, -0.5, 0, 0.5, 1.1]))
  assert.equal(Buffer.from(bytes).toString('hex'), '008000c000000040ff7f')
})

test('GPT can replace detector pitches, rhythm and staff while retaining the purchased settings', () => {
  const score = hybridScore(
    { ...draft, level: 'Advanced', style: 'Pop ballad', layout: 'Compact' },
    {
      ...valid,
      meter: '3/8',
      fifths: -2,
      pickup: true,
      notes: [
        [12, 4, 67, 88, 1],
        [8, 4, 48, 64, 2],
      ],
    },
    pcm.byteLength,
  )
  assert.deepEqual(
    score.notes.map((n) => [n.pitch, n.start, n.duration, n.staff]),
    [
      [48, 1, 0.5, 2],
      [67, 1.5, 0.5, 1],
    ],
  )
  assert.deepEqual(
    [score.bpm, score.level, score.style, score.layout],
    [120, 'Advanced', 'Pop ballad', 'Compact'],
  )
  const xml = musicXML(score)
  assert.match(xml, /<beats>3<\/beats><beat-type>8<\/beat-type>/)
  assert.match(xml, /<fifths>-2<\/fifths>/)
})

test('reject fragments, impossible events and duplicate attacks before publishing a revision', () => {
  for (const notes of [
    [[0, 2, 3, 90, 1]],
    [
      [0, 16, 60, 90, 1],
      [4, 2, 60, 80, 2],
    ],
    [[0, 2, 60, 90, 3]],
    [[25, 2, 60, 80, 1]],
  ]) {
    assert.throws(() => hybridScore(draft, { ...valid, notes }, pcm.byteLength))
  }
  const full = { ...draft, notes: [...draft.notes, { ...draft.notes[0], start: 20 }] }
  assert.throws(() => hybridScore(full, valid, pcm.byteLength * 16), /Incomplete/)
})

test('reject incomplete responses, refusals, and unexpected model output', async (t) => {
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'fixture-openai'
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  })
  const output = (value) => [
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] },
  ]
  let data
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(data))
  for (data of [
    { status: 'incomplete', output: output(valid) },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] },
    { status: 'completed', output: output({ ...valid, meter: '0/0' }) },
    { status: 'completed', output: output({ ...valid, fifths: 8 }) },
    { status: 'completed', output: output({ ...valid, notes: [] }) },
  ]) {
    await assert.rejects(analyzeAudio(pcm, draft, new AbortController().signal))
  }
  data = { status: 'completed', output: output(valid) }
  assert.deepEqual(
    await analyzeAudio(pcm, draft, new AbortController().signal),
    hybridScore(draft, valid, pcm.byteLength),
  )
  for (const [recordingType, match] of [
    ['solo', /One instrument plays alone/],
    ['mix', /Reduce the mix/],
    ['unsure', /Listen for a solo performance or a mix/],
  ]) {
    const result = await analyzeAudio(pcm, { ...draft, recordingType }, new AbortController().signal)
    assert.equal(result.recordingType, recordingType)
    assert.match(JSON.parse(request.mock.calls.at(-1).arguments[1].body).instructions, match)
  }
})

test('OpenAI credit and rate failures are classified without exposing provider details', async (t) => {
  const prior = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'fixture-openai'
  t.after(() => {
    if (prior === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prior
  })
  let code
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { code, message: 'private diagnostic' } }, { status: 429 }),
  )
  for (const [value, reason] of [
    ['credit_balance_exhausted', 'credits'],
    ['rate_limit_exceeded', 'limit'],
  ]) {
    code = value
    await assert.rejects(analyzeAudio(pcm, draft, new AbortController().signal), {
      reason,
      message: 'Audio review rejected',
    })
  }
})
