import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clarifyMix } from '../lib/mix.ts'
import { readPerformance } from '../lib/performance.ts'

// Calibration tones only. The center carries the bass. The upper tone has
// opposite polarity in the two channels, so summing them loses it entirely.
function probe({
  width = 4000,
  octave = false,
  double = false,
  tail = 0,
  lowerVoice = false,
  competing = false,
  bassRival = 0,
} = {}) {
  const beats = Array.from({ length: 12 }, (_, i) => i / 2)
  const notes = beats.flatMap((start) => [
    { source: 'bass', pitch: 45, start, duration: 0.4, confidence: 0.9, velocity: 0.6 },
    ...[0, 0.25].map((offset) => ({
      source: 'harmony',
      pitch: 45,
      start: start + offset,
      duration: 0.08,
      confidence: 0.7,
      velocity: 0.5,
    })),
  ])
  if (octave)
    for (let start = 0; start < 6; start += 0.25)
      notes.push({ source: 'lead', pitch: 81, start, duration: 0.2, confidence: 0.9, velocity: 0.6 })
  if (bassRival)
    notes.push({ source: 'bass', pitch: 57, start: 2, duration: 0.4, confidence: bassRival, velocity: 0.6 })
  if (competing)
    notes.push({ source: 'lead', pitch: 62, start: 2, duration: 0.45, confidence: 0.61, velocity: 0.7 })
  if (lowerVoice)
    notes.push({ source: 'lead', pitch: 57, start: 2, duration: 0.2, confidence: 0.85, velocity: 0.7 })
  const duration = 6 + tail
  const pcm = new Int16Array(2 * Math.round(44100 * duration))
  for (let i = 0; i < pcm.length / 2; i++) {
    const phase = (2 * Math.PI * i) / 44100
    const center = 8000 * Math.sin(110 * phase) + (double ? 4000 * Math.sin(440 * phase) : 0)
    const side = width * Math.sin((octave ? 880 : 440) * phase)
    pcm[2 * i] = center + side
    pcm[2 * i + 1] = center - side
  }
  const original = { version: 1, beats, pedals: [], notes }
  const result = clarifyMix(original, pcm.buffer, 2)
  readPerformance(result, duration)
  return { result, original, line: result.notes.filter((n) => n.source === 'lead') }
}

test('stereo difference recovers a lead canceled by the center mix without a brief octave dip', () => {
  const { line } = probe({ lowerVoice: true })
  assert.equal(line.length, 24)
  assert.ok(line.every((n) => n.pitch === 69))
})

test('an almost mono signal does not amplify a tiny stereo residual into a new melody', () => {
  const { original, result } = probe({ width: 80 })
  assert.equal(result, original)
})

test('a clipped trailing fraction of an eighth cannot add a spectral-only attack', () => {
  const { line } = probe({ tail: 0.16 })
  assert.equal(line.length, 24)
  assert.ok(line.every((n) => n.start < 6))
})

test('a simultaneous lower octave can support the lead but is never added from a lone upper tone', () => {
  const { result, line } = probe({ octave: true, double: true })
  const doubled = result.notes.filter((n) => n.source === 'harmony')
  assert.ok(line.length && line.every((n) => n.pitch === 81))
  assert.equal(doubled.length, line.length)
  assert.ok(doubled.every((n, i) => n.pitch === 69 && n.velocity < line[i].velocity))
  assert.ok(!probe({ octave: true }).result.notes.some((n) => n.source === 'harmony'))
})

test('a longer, weaker competing voice cannot interrupt a supported lead in a dense mix', () => {
  const { line } = probe({ octave: true, competing: true })
  assert.equal(line.length, 24)
  assert.ok(line.every((n) => n.pitch === 81))
})

test('the dense mix uses neighboring bass detections only for close octave decisions', () => {
  for (const [bassRival, expected] of [[0.92, 45], [0.99, 57]]) {
    const { original, result } = probe({ octave: true, bassRival })
    assert.notEqual(result, original)
    assert.equal(result.notes.find((n) => n.start === 2 && n.source === 'bass')?.pitch, expected)
    assert.equal(original.notes.filter((n) => n.start === 2 && n.source === 'bass').length, 2)
  }
})
