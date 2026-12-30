import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clarifyMix } from '../lib/mix.ts'
import { readPerformance } from '../lib/performance.ts'

// Four bars of calibration tones. The same strong upper chord tone competes
// with a reachable fifth through a rest, a bass change and a low lead.
function phrase(root) {
  const beats = Array.from({ length: 16 }, (_, i) => i / 2)
  const notes = []
  const pcm = new Int16Array(8 * 44100)
  for (let slot = 0; slot < 32; slot++) {
    const bar = Math.floor(slot / 8)
    const step = slot % 8
    if (bar === 1 && (step === 3 || step === 4)) continue
    function tone(source, pitch, gain) {
      const duration = source === 'harmony' ? 0.08 : 0.22
      notes.push({ source, pitch, duration, start: slot / 4, confidence: 0.9, velocity: 0.7 })
      const frequency = 440 * 2 ** ((pitch - 69) / 12)
      for (let j = 0; j < 11025; j++)
        pcm[slot * 11025 + j] += gain * Math.sin((2 * Math.PI * frequency * j) / 44100)
    }
    tone('lead', bar === 3 && step === 3 ? root + 15 : root + 36, 6000)
    if (step === 0 || step % 2) tone('bass', root + (bar === 2 && step === 3 ? 2 : 0), 6000)
    if (step % 2) {
      tone('harmony', root + 7, 6500)
      tone('harmony', root + 16, 7600)
    }
  }
  const raw = { version: 1, beats, notes, pedals: [] }
  const mix = clarifyMix(raw, pcm.buffer, 1)
  assert.notEqual(mix, raw)
  readPerformance(mix, 8)
  assert.deepEqual(
    mix.chords?.map((c) => c.bar),
    [0, 1, 3],
  )
  return mix.notes.filter((n) => n.source === 'bass')
}

test('a recurring accompaniment leaves a silent beat clear of attacks and held bass notes', () => {
  const line = phrase(40)
  assert.ok(line.some((n) => n.start === 2.25))
  assert.ok(line.some((n) => n.start === 3.25))
  assert.ok(line.every((n) => n.start >= 3.25 || n.start + n.duration <= 2.75))
})

test('a repeated chord on either side of a moving bass bar cannot overwrite its distinct contour', () => {
  const line = phrase(40)
  const middle = line.filter((n) => n.start >= 4 && n.start < 6)
  assert.deepEqual(
    middle.map((n) => [n.start, n.pitch]),
    [
      [4, 40],
      [4.25, 40],
      [4.75, 42],
      [5.25, 40],
      [5.75, 40],
    ],
  )
})

test('voicing stays playable between anchors and below a descending lead across keys', () => {
  for (const root of [40, 42]) {
    const line = phrase(root)
    assert.ok(line.some((n) => n.start < 2 && n.pitch !== root))
    assert.ok(line.find((n) => n.start === 6.75)?.pitch < root + 15)
    for (const [i, n] of line.entries()) {
      if (i) assert.ok(Math.abs(n.pitch - line[i - 1].pitch) <= 12)
    }
    for (const bar of [0, 2, 4, 6]) {
      assert.equal(line.find((n) => n.start === bar)?.pitch, root)
      assert.equal(line.find((n) => n.start === bar + 1.75)?.pitch, root)
    }
  }
})
