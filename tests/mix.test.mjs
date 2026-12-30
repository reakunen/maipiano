import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clarifyMix } from '../lib/mix.ts'
import { readPerformance, scorePerformance } from '../lib/performance.ts'
import { writtenLength } from '../lib/rhythm.ts'

test('short release restoration respects rests, sustained notes and the next attack', () => {
  assert.equal(writtenLength(0, 0.5, 0.25), 0.5)
  assert.equal(writtenLength(0, 0.5, 0.12), 0.25)
  assert.equal(writtenLength(0, 2, 0.25), 0.25)
  assert.equal(writtenLength(0.5, 0.25, 0.25), 0.25)
  assert.equal(writtenLength(0, 2, 1.5), 1.5)
})

function fixture() {
  const beats = Array.from({ length: 12 }, (_, i) => i * 0.5)
  const notes = beats.flatMap((start) => [
    { source: 'bass', pitch: 45, start: start + 0.06, duration: 0.21, confidence: 0.85, velocity: 0.5 },
    ...[0, 0.25].map((offset) => ({
      source: 'harmony',
      pitch: 69,
      start: start + offset,
      duration: 0.08,
      confidence: 0.7,
      velocity: 0.6,
    })),
  ])
  return { version: 1, pedals: [], beats, notes }
}

test('mixed audio with a steady pulse can align early and late events without changing the detections', () => {
  const p = fixture(),
    original = structuredClone(p)
  const pcm = new Int16Array(44100 * 6)
  // Two detuned calibration tones with a half-second gap.
  for (let i = 0; i < pcm.length; i++) {
    const t = i / 44100
    if (t >= 2 && t < 2.5) continue
    pcm[i] = 8000 * (Math.sin(2 * Math.PI * 432 * t) + Math.sin(2 * Math.PI * 108 * t))
  }
  const cleaned = clarifyMix(p, pcm.buffer, 1)
  assert.notEqual(cleaned, p)
  assert.deepEqual(original, p)
  readPerformance(cleaned, 6)
  assert.ok(cleaned.notes.every((n) => Number.isInteger(n.start * 4)))
  assert.ok(cleaned.notes.every((n) => n.start < 2 || n.start >= 2.5))
  assert.ok(cleaned.notes.some((n) => n.pitch === 69))
  const score = scorePerformance({ title: 'Test', composer: '', level: 'Intermediate' }, cleaned, true)
  assert.equal(score.bpm, 120)
  assert.deepEqual(new Set(score.notes.map((n) => n.staff)), new Set([1, 2]))
})

test('a brief octave overtone stays below the cost of two leaps and the bass stays softer', () => {
  const p = fixture()
  const pcm = new Int16Array(44100 * 6)
  for (let i = 0; i < pcm.length; i++) {
    const t = i / 44100
    pcm[i] =
      7000 * (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 110 * t)) +
      (t >= 2 && t < 2.25 ? 6500 * Math.sin(2 * Math.PI * 880 * t) : 0)
  }
  const cleaned = clarifyMix(p, pcm.buffer, 1)
  const upper = cleaned.notes.filter((n) => n.source === 'lead')
  const lower = cleaned.notes.filter((n) => n.source === 'bass')
  assert.equal(upper.length, 24)
  assert.ok(upper.every((n) => n.pitch === 69))
  assert.equal(lower[0].duration, 0.5)
  assert.ok(lower[0].velocity < upper[0].velocity)
})

test('silence, irregular beats and sixteenth-note passages keep the original events', () => {
  const p = fixture()
  const empty = new ArrayBuffer(44100 * 6 * 2)
  assert.equal(clarifyMix(p, empty, 1), p)
  const audible = new Int16Array(44100 * 6)
  for (let i = 0; i < audible.length; i++) audible[i] = 8000 * Math.sin((2 * Math.PI * 440 * i) / 44100)
  assert.notEqual(clarifyMix(p, audible.buffer, 1), p)
  p.beats[3] += 0.15
  assert.equal(clarifyMix(p, audible.buffer, 1), p)
  p.beats[3] -= 0.15
  for (const n of p.notes) if (n.source === 'harmony' && !Number.isInteger(n.start * 2)) n.start -= 0.125
  assert.equal(clarifyMix(p, audible.buffer, 1), p)
})

test('quantization follows the fitted pulse when detected beats jitter around a steady recording', () => {
  const p = fixture()
  for (const n of p.notes) if (n.source === 'harmony') n.start += 0.045
  for (let i = 1; i < p.beats.length - 1; i++) p.beats[i] += i % 2 ? -0.035 : 0.035
  const pcm = new Int16Array(44100 * 6)
  for (let i = 0; i < pcm.length; i++) {
    const t = i / 44100
    pcm[i] = 7000 * (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 110 * t))
  }
  const cleaned = clarifyMix(p, pcm.buffer, 1)
  readPerformance(cleaned, 6)
  const score = scorePerformance({ title: 'Test', composer: '' }, cleaned, true)
  assert.equal(score.bpm, 120)
  assert.deepEqual(
    score.notes.filter((n) => n.staff === 1).map((n) => n.start),
    Array.from({ length: 24 }, (_, i) => i / 2),
  )
})

test('a lower piano attack between bass notes needs both a detection and fresh audio evidence', () => {
  const p = fixture()
  for (const start of p.beats) {
    p.notes.push({
      source: 'harmony',
      pitch: 52,
      start: start + 0.25,
      duration: 0.2,
      confidence: 0.8,
      velocity: 0.5,
    })
  }
  function leftHand(detections, signal) {
    const pcm = new Int16Array(44100 * 6)
    for (let i = 0; i < pcm.length; i++) {
      const t = i / 44100
      const answer = signal(t) ? Math.sin(2 * Math.PI * 164.81 * t) : 0
      pcm[i] = 6500 * (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 110 * t) + answer)
    }
    const cleaned = clarifyMix(detections, pcm.buffer, 1)
    assert.notEqual(cleaned, detections)
    const score = scorePerformance({ title: 'Test', composer: '' }, cleaned, true)
    return score.notes.filter((n) => n.staff === 2).map((n) => [n.start, n.pitch])
  }
  const offbeats = (t) => t % 0.5 >= 0.25
  const bassOnly = p.beats.map((_, i) => [i, 45])
  assert.deepEqual(
    leftHand(p, offbeats),
    p.beats.flatMap((_, i) => [
      [i, 45],
      [i + 0.5, 52],
    ]),
  )
  assert.deepEqual(
    leftHand(p, () => false),
    bassOnly,
  )
  assert.deepEqual(
    leftHand(p, () => true),
    bassOnly,
  )
  assert.deepEqual(leftHand(fixture(), offbeats), bassOnly)
})

test('repeating accompaniment is not a new melody attack on each offbeat', () => {
  const p = fixture()
  for (const note of p.notes) {
    if (note.source === 'bass') note.start += 0.25
    else if (!Number.isInteger(note.start * 2)) note.pitch = 64
  }
  const pcm = new Int16Array(44100 * 6)
  for (let i = 0; i < pcm.length; i++) {
    const t = i / 44100
    const tone = (hz) => Math.sin(2 * Math.PI * hz * t)
    pcm[i] = 6000 * (t % 0.5 >= 0.25 ? tone(110) + tone(330) + tone(392) : tone(440))
  }
  const result = clarifyMix(p, pcm.buffer, 1)
  assert.notEqual(result, p)
  assert.deepEqual(
    result.notes.filter((n) => n.source === 'lead').map((n) => n.start),
    p.beats,
  )
})
