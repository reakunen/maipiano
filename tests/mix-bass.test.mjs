import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clarifyMix } from '../lib/mix.ts'
import { readPerformance } from '../lib/performance.ts'

// Calibration tones. Keep the separated bass, pitch evidence in the mix,
// and the detector's harmony labels independently controllable.
function pulse({
  root = 40,
  third = 4,
  confirm = true,
  sustain = false,
  answer = false,
  moving = false,
  triple = false,
} = {}) {
  const beats = Array.from({ length: 12 }, (_, k) => k / 2)
  const notes = []
  const pcm = new Int16Array(6 * 44100)
  for (let i = 0; i < 24; i++) {
    const start = i / 4
    const note = (source, pitch, duration) =>
      notes.push({ source, pitch, start, duration, confidence: 0.82, velocity: 0.6 })
    const slot = i % 8
    const attack = [0, 1, 3, 5, 7].includes(slot)
    if (attack) note('bass', root + (moving && slot === 3 ? 2 : 0), 0.21)
    note('lead', root + 36, 0.2)
    note('harmony', confirm ? root + 19 : root + 26, 0.08)
    if (confirm && slot === 3) note('harmony', root + 12 + third, 0.08)
    if (triple) for (const n of notes) if (n.start === start) n.velocity = i % 6 === 0 ? 1 : 0.3
    const keys = [root + 36]
    if (attack) keys.push(root)
    if (sustain || slot % 2) keys.push(root + 7, root + 12 + third)
    if (answer && slot === 2) keys.push(root + 19)
    for (const pitch of keys) {
      const frequency = 440 * 2 ** ((pitch - 69) / 12)
      for (let j = 0; j < 11025; j++)
        pcm[i * 11025 + j] += 5800 * Math.sin((2 * Math.PI * frequency * j) / 44100)
    }
  }
  const p = { version: 1, beats, notes, pedals: [] }
  const original = structuredClone(p)
  const clarified = clarifyMix(p, pcm.buffer, 1)
  assert.notEqual(clarified, p)
  assert.deepEqual(p, original)
  readPerformance(clarified, 6)
  if (triple) assert.equal(clarified.chords, undefined)
  else if (!moving) assert.equal(clarified.chords?.length, 3)
  return clarified.notes.filter((n) => n.source === 'bass' && n.start < 2).map((n) => [n.start, n.pitch])
}

test('stable repeated bass can move through confirmed harmony without losing anchors', () => {
  for (const [root, third] of [
    [40, 4],
    [42, 3],
  ]) {
    assert.deepEqual(pulse({ root, third }), [
      [0, root],
      [0.25, root + 7],
      [0.75, root + 12 + third],
      [1.25, root + 7],
      [1.75, root],
    ])
  }
})

test('sustained overtones and unsupported chord tones leave bass attacks alone', () => {
  const unvoiced = [0, 0.25, 0.75, 1.25, 1.75].map((t) => [t, 40])
  assert.deepEqual(pulse({ confirm: false }), unvoiced)
  assert.deepEqual(pulse({ sustain: true }), unvoiced)
})

test('a moving bass line keeps its own pitches and rhythm', () => {
  assert.deepEqual(pulse({ moving: true }), [
    [0, 40],
    [0.25, 40],
    [0.75, 42],
    [1.25, 40],
    [1.75, 40],
  ])
})

test('a fresh, separate high harmony onset can answer in a reachable octave', () => {
  assert.deepEqual(
    pulse({ answer: true }).find(([t]) => t === 0.5),
    [0.5, 47],
  )
  assert.deepEqual(
    pulse({ answer: true, confirm: false }).find(([t]) => t === 0.5),
    undefined,
  )
})

test('strong triple accents keep the bass out of the four-beat voicing pass', () => {
  assert.ok(pulse({ triple: true }).every(([, pitch]) => pitch === 40))
})
