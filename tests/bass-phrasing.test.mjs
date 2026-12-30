import test from 'node:test'
import assert from 'node:assert/strict'
import { bassPath, connectionProbability } from '../lib/bass-phrasing.ts'

test('the learned bass contour ranks a connected figure over repeated fifths', () => {
  for (const base of [36, 38, 41, 46]) {
    const options = [[0], [7], [7, 12], [7], [0]].map((steps) => steps.map((n) => base + n))
    assert.deepEqual(
      bassPath(options),
      [0, 7, 12, 7, 0].map((n) => base + n),
    )
  }
})

test('the decoder can only select candidates that fit between both anchors', () => {
  assert.deepEqual(bassPath([[40], [44, 52], [60], [53]]), [40, 52, 60, 53])
  assert.equal(bassPath([[40], [53], [40]]), undefined)
  assert.deepEqual(bassPath([[40], [47], [47], [40]]), [40, 47, 47, 40])
})

test('release estimates adapt to local pulse and become conservative around rests', () => {
  for (const tick of [0.2, 0.38, 0.44]) {
    const line = (steps) => steps.map((i) => ({ start: tick * i }))
    assert.ok(connectionProbability(line([0, 1, 2, 3, 4, 5, 6]), 2) > 0.9)
    assert.ok(connectionProbability(line([0, 1, 2, 5, 6, 7, 8]), 2) < 0.5)
    assert.equal(connectionProbability(line([0, 1, 2]), 1), 0)
  }
})
