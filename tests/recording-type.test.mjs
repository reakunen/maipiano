import assert from 'node:assert/strict'
import test from 'node:test'
import { pianoReduction } from '../lib/recording-type.ts'
import { scoreSchema } from '../lib/score-schema.ts'

test('mix reduction keeps outer voices, strong inner tones and sparse attacks without changing the input', () => {
  const notes = [62, 41, 66, 55, 70, 64, 61].map((pitch, i) => ({
    pitch,
    start: i === 6 ? 1 : 0,
    velocity: [0.8, 0.4, 0.6, 0.45, 0.5, 0.9, 0.3][i],
    duration: 0.5,
  }))
  const original = structuredClone(notes)
  const reduced = pianoReduction(notes)
  assert.deepEqual(reduced, [notes[1], notes[0], notes[5], notes[4], notes[6]])
  assert.deepEqual(notes, original)
  const score = { title: 'Test', composer: '', beats: 4, bpm: 100, notes }
  for (const recordingType of ['solo', 'mix', 'unsure', undefined]) {
    assert.equal(scoreSchema.parse({ ...score, recordingType }).recordingType, recordingType)
  }
  assert.equal(scoreSchema.safeParse({ ...score, recordingType: 'invalid' }).success, false)
})

test('browser mix only removes a weak octave echo over a continuing voice', () => {
  const notes = [
    { pitch: 60, start: 0, duration: 0.75, velocity: 0.85 },
    { pitch: 72, start: 0.5, duration: 0.25, velocity: 0.32 },
    { pitch: 60, start: 0.75, duration: 0.25, velocity: 0.8 },
  ]
  assert.deepEqual(pianoReduction(notes), [notes[0], notes[2]])
  assert.equal(pianoReduction([{ ...notes[0], duration: 0.5 }, ...notes.slice(1)]).length, 3)
  assert.equal(pianoReduction([notes[0], { ...notes[1], velocity: 0.72 }, notes[2]]).length, 3)
})
