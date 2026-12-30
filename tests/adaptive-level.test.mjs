import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimateLevel, levelSettings, resolveLevel } from '../lib/adaptive-level.ts'
import { scoreSchema } from '../lib/score-schema.ts'
import { editorCopy } from '../lib/score-editor.ts'
import { playingLevels } from '../lib/score.ts'

const pattern = (step, pitches = [64]) =>
  Array.from({ length: 12 }, (_, index) =>
    pitches.map((pitch) => ({ start: index * step, pitch, duration: step, velocity: 0.5 })),
  ).flat()

test('Adaptive measures actual note speed within each hand', () => {
  const notes = pattern(0.5)
  assert.equal(estimateLevel({ notes, bpm: 60 }), 'Beginner')
  assert.equal(estimateLevel({ notes, bpm: 120 }), 'Intermediate')
  assert.equal(estimateLevel({ notes, bpm: 180 }), 'Advanced')
  const alternating = notes.map((n, i) => ({ ...n, staff: (i % 2) + 1 }))
  assert.equal(estimateLevel({ notes: alternating.reverse(), bpm: 120 }), 'Beginner')
})

test('Adaptive counts repeated chord shapes, large reaches and leaps without treating one outlier as a trend', () => {
  const level = (notes) => estimateLevel({ notes, bpm: 100 })
  assert.equal(level(pattern(1, [48, 67])), 'Beginner')
  assert.equal(level(pattern(1, [64, 67, 71])), 'Intermediate')
  assert.equal(level(pattern(1, [64, 67, 71, 74])), 'Advanced')
  assert.equal(level(pattern(1, [60, 74])), 'Beginner')
  assert.equal(level(pattern(1, [60, 74]).map((n) => ({ ...n, staff: 1 }))), 'Advanced')
  assert.equal(level(pattern(0.5).map((n, i) => ({ ...n, pitch: i % 2 ? 77 : 65 }))), 'Advanced')
  assert.equal(level([...pattern(1), ...pattern(1, [69, 72, 76]).slice(0, 3)]), 'Beginner')
})

test('Adaptive follows revised notes, preserves detections and leaves explicit levels and older scores alone', () => {
  const source = { title: 'Test', composer: '', bpm: 120, beats: 4, notes: pattern(1) }
  const initial = resolveLevel({ ...source, ...levelSettings('Adaptive') })
  assert.equal(initial.level, 'Beginner')
  assert.equal(initial.notes, source.notes)
  const revised = resolveLevel({ ...scoreSchema.parse(initial), notes: pattern(0.25) })
  assert.equal(revised.level, 'Advanced')
  assert.equal(editorCopy(revised).adaptive, undefined)
  assert.equal(resolveLevel(source), source)
  for (const choice of playingLevels) {
    const chosen = { ...source, ...levelSettings(choice) }
    assert.equal(resolveLevel(chosen), chosen)
    assert.equal(chosen.level, choice)
  }
})
