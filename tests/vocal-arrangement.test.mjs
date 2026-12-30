import test from 'node:test'
import assert from 'node:assert/strict'
import { clarifyMix } from '../lib/mix.ts'
import { scorePerformance } from '../lib/performance.ts'
import { arrangeVocals } from '../lib/vocal-arrangement.ts'

const event = (source, pitch, start, duration, confidence = 0.9) => ({
  source,
  pitch,
  start,
  duration,
  confidence,
  velocity: 0.75,
})
function fixture() {
  const notes = []
  for (let i = 0; i < 64; i++) {
    const t = i * 0.25
    notes.push(event('harmony', 96, t, 0.15))
    if (i % 2 === 0) notes.push(event('lead', 60 + (i % 4), t, 0.29))
    if (i >= 4 && i % 2 === 0) notes.push(event('bass', 40 + (Math.floor((i - 4) / 8) % 2) * 2, t, 0.32))
  }
  // A real sixteenth between beats and a short slide into a longer note.
  notes.push(event('lead', 65, 0.375, 0.1), event('lead', 61, 1.94, 0.06))
  const beats = Array.from({ length: 32 }, (_, i) => i * 0.5).filter((t) => t !== 8)
  return { notes, beats, pedals: [], version: 1 }
}
const spectrum = (times) => times.map(() => new Float64Array(90).fill(0.08))

test('lost beats do not force a steady vocal mix through the raw detector path', () => {
  const p = fixture()
  const copy = structuredClone(p)
  const audio = new Int16Array(16 * 44100)
  for (let i = 0; i < audio.length; i++) audio[i] = 8000 * Math.sin((i * 2 * Math.PI * 220) / 44100)
  const result = clarifyMix(p, audio.buffer, 1)
  assert.notEqual(result, p)
  assert.deepEqual(copy, p)
  assert(result.notes.every((n) => n.pitch !== 96 && n.pitch !== 61))
  assert(result.notes.some((n) => n.pitch === 65 && Math.abs(n.start - 0.375) < 0.01))
  assert(result.notes.every((n) => n.start >= 0 && n.start + n.duration <= 16.0001))
  const score = scorePerformance({ title: 'Fixture', composer: '', adaptive: true }, result, true)
  assert.equal(score.bpm, 120)
  assert.equal(score.pickup, true)
  assert.equal(score.notes.find((n) => n.staff === 2).start, 4)
  assert.equal(score.notes[0].start, 2)
})

test('genuine tempo changes, missing vocal evidence, silence and missing sections cause abstention', () => {
  const p = fixture()
  assert.equal(
    arrangeVocals(p, 16, (times) => times.map(() => new Float64Array(90))),
    undefined,
  )
  const warp = p.notes.map((n) => (n.start < 8 ? n : { ...n, start: 8 + 1.23 * (n.start - 8) }))
  assert.equal(arrangeVocals({ ...p, notes: warp }, 18, spectrum), undefined)
  assert.equal(
    arrangeVocals({ ...p, notes: p.notes.filter((n) => n.source !== 'lead') }, 16, spectrum),
    undefined,
  )
  p.notes.push(event('harmony', 63, 19, 0.2))
  const withAnswer = arrangeVocals(p, 20, spectrum)
  assert(withAnswer.notes.some((n) => n.pitch === 63 && Math.abs(n.start - 19) < 0.01))
  // A shorter attack still needs coverage even if it fails the test for
  // promoting a harmony note to a standalone melody.
  p.notes.at(-1).duration = 0.14
  assert.equal(arrangeVocals(p, 20, spectrum), undefined)
})

test('an isolated octave error resolves without filling a real rest or losing deliberate repeated notes', () => {
  const p = fixture()
  p.notes = p.notes.filter((n) => n.start < 7 || n.start >= 8)
  p.notes.find((n) => n.start === 4 && n.source === 'lead').pitch = 74
  p.notes.push(event('lead', 62, 4.25, 0.14))
  const line = arrangeVocals(p, 16, spectrum).notes.filter((n) => n.source === 'lead')
  assert.deepEqual(
    line.filter((n) => n.start >= 3.99 && n.start < 4.4).map((n) => n.pitch),
    [62, 62],
  )
  assert(!line.some((n) => n.start < 7.99 && n.start + n.duration > 7.01))
})
