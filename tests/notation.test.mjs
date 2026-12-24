import test from 'node:test'
import assert from 'node:assert/strict'
import { encodePCM, applyNotation } from '../lib/notation.ts'
import { analyzeAudio } from '../lib/openai-notation.ts'
import { musicXML } from '../lib/musicxml.ts'

test('PCM matches the inline audio format and clamps samples', () => {
  const bytes = encodePCM(new Float32Array([-2, -0.5, 0, 0.5, 1.1]))
  assert.equal(Buffer.from(bytes).toString('hex'), '008000c000000040ff7f')
})

test('changing pulse and meter preserves the original note times', () => {
  const score = {
    bpm: 90,
    beats: 4,
    title: 'Test',
    composer: '',
    notes: [{ pitch: 60, start: 0.5, duration: 1, velocity: 0.8 }],
  }
  const updated = applyNotation(score, 45, '3/8', -2)
  assert.deepEqual(updated.notes, [{ ...score.notes[0], start: 0.25, duration: 0.5 }])
  assert.deepEqual(applyNotation(updated, 90, '4/4').notes, score.notes)
  const xml = musicXML(updated)
  assert.match(xml, /<beats>3<\/beats><beat-type>8<\/beat-type>/)
  assert.match(xml, /<fifths>-2<\/fifths>/)
})

test('reject incomplete responses, refusals, and unexpected model output', async (t) => {
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'fixture-openai'
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  })
  const valid = { meter: '4/4', fifths: 0, pulse: 'same' }
  const output = (value) => [
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] },
  ]
  let data
  t.mock.method(globalThis, 'fetch', async () => Response.json(data))
  for (data of [
    { status: 'incomplete', output: output(valid) },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] },
    { status: 'completed', output: output({ ...valid, meter: '0/0' }) },
    { status: 'completed', output: output({ ...valid, fifths: 8 }) },
    { status: 'completed', output: output({ ...valid, notes: [] }) },
  ]) {
    await assert.rejects(analyzeAudio(new ArrayBuffer(2), 90, 0, new AbortController().signal))
  }
  data = { status: 'completed', output: output(valid) }
  assert.deepEqual(await analyzeAudio(new ArrayBuffer(2), 90, 0, new AbortController().signal), valid)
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
    await assert.rejects(analyzeAudio(new ArrayBuffer(2), 90, 0, new AbortController().signal), {
      reason,
      message: 'Audio review rejected',
    })
  }
})
