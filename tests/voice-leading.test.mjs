import test from 'node:test'
import assert from 'node:assert/strict'
import { phrasePreference, phraseScore } from '../lib/voice-leading.ts'
import { strongestLead } from '../lib/performance.ts'

test('worker reproduces the offline tree scores across keys and with missing outer context', () => {
  for (const base of [41, 52, 64, 72]) {
    const line = [-2, 0, 4, 6].map((step) => base + step)
    assert.ok(Math.abs(phraseScore('lead', base + 2, line) - 4.041615) < 0.000001)
    assert.ok(Math.abs(phraseScore('bass', base + 2, line) - 3.531288) < 0.000001)
    const short = [undefined, base, base + 3, undefined]
    assert.ok(Math.abs(phraseScore('lead', base, short) - 1.165387) < 0.000001)
  }
})

test('repeated bass figures can favor the returning octave over the nearest detection', () => {
  const anchors = new Map([[0, 48], [2, 41], [6, 41], [8, 48]])
  const preference = phrasePreference('bass', 48, 36, 4, anchors)
  assert.ok(preference > 0.9)
  assert.equal(phrasePreference('bass', 36, 48, 4, anchors), -preference)
  assert.equal(phrasePreference('bass', 48, 41, 4, anchors), 0)
})

test('context disambiguates a passing note without overriding a strongly supported lead', () => {
  const anchors = new Map([[0, 60], [1, 62], [3, 66], [4, 68]])
  const bias = phrasePreference('lead', 62, 64, 2, anchors)
  const lead = (pitch, confidence) => ({ source: 'lead', pitch, confidence, velocity: 0.7, duration: 0.25 })
  const pair = [lead(62, 0.79), lead(64, 0.8)]
  assert.equal(strongestLead(pair, 62).pitch, 62)
  assert.equal(strongestLead(pair, 62, bias).pitch, 64)
  assert.equal(strongestLead([lead(62, 1), pair[1]], 62, bias).pitch, 62)
})

test('phrase ranking abstains across rests, outside the trained span and at phrase edges', () => {
  const anchors = new Map([[0, 60], [6, 64]])
  assert.equal(phrasePreference('lead', 60, 62, 1, anchors), 0)
  assert.equal(phrasePreference('lead', 60, 62, 0, anchors), 0)
  assert.equal(phrasePreference('lead', 60, 62, 6, anchors), 0)
  assert.equal(phrasePreference('lead', 60, 73, 3, anchors), 0)
})

test('vocal octaves take the shorter path through both neighbors or defer on ties', () => {
  const anchors = new Map([[0, 60], [2, 72]])
  assert.equal(phrasePreference('lead', 60, 72, 1, anchors), 0)
  anchors.set(2, 60)
  assert.equal(phrasePreference('lead', 60, 72, 1, anchors), 1)
})
