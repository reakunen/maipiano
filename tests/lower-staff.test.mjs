import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { selectLower, staffFeatures, lowerProbability } from '../training/lower-staff.ts'
import { regularPulse } from '../training/pulse.ts'
import { coverGrid } from '../lib/cover-timing.ts'
import { scoreCoverGrid, pianoCover } from '../lib/piano-cover.ts'

const model = JSON.parse(readFileSync(new URL('../training/lower-model.json', import.meta.url), 'utf8'))
const note = (pitch, start = 0, source = 'harmony', confidence = 0.9) => ({
  pitch,
  start,
  source,
  confidence,
  duration: 0.35,
  velocity: 0.6,
})
const evidence = (...notes) => ({ notes, candidates: [], bass: [] })

test('staff features describe only the keyboard attacks within two beats', () => {
  const groups = [
    { tick: 0, keys: [45, 57, 60] },
    { tick: 3, keys: [67] },
    { tick: 4, keys: [43, 62] },
    { tick: 16, keys: [69] },
  ]
  const row = staffFeatures(groups, 1)
  assert.deepEqual(row, [67, 1, 0, 0, 1, -22, -7, -22, 3, 1, -24, -5, -24, 1])
  assert.equal(lowerProbability(model.trees, row).toFixed(6), '0.043256')
  assert.equal(lowerProbability(model.trees, staffFeatures(groups, 0)).toFixed(6), '0.959899')
  assert.deepEqual(staffFeatures(groups, 3), staffFeatures(groups.slice(-1), 0))
})

test('the experimental selectors leave a dedicated bass part and its gaps intact', () => {
  const grid = { ...evidence(note(40), note(64)), bass: [note(43, 1, 'bass')] }
  for (const mode of ['existing', 'learned', 'low', 'strict'])
    assert.equal(selectLower(grid, [6], mode), grid.bass)
})

test('a low singer or a competing upper-line candidate can veto reassignment', () => {
  const grid = evidence(note(46), note(66), note(45, 0.25, 'lead'))
  assert.deepEqual(selectLower(grid, [6], 'learned'), [])
  grid.candidates.push(grid.notes.pop())
  assert.deepEqual(selectLower(grid, [6], 'strict'), [])
  grid.candidates[0].start = 0.5
  assert.deepEqual(selectLower(grid, [6], 'strict'), [grid.notes[0]])
})

test('require a real low attack, model support and distinct nearby upper activity', () => {
  const low = note(46)
  const high = note(66, 0.5)
  const grid = evidence(low, high)
  assert.deepEqual(selectLower(evidence(low), [6], 'strict'), [])
  assert.deepEqual(selectLower(evidence(low, note(48)), [6], 'strict'), [])
  assert.deepEqual(selectLower(evidence(note(42, 0, 'harmony', 0.6), low, high), [6], 'strict'), [])
  assert.deepEqual(selectLower(grid, [-5], 'strict'), [])
  assert.deepEqual(selectLower(grid, [2], 'learned'), [low])
  assert.deepEqual(selectLower(grid, [2], 'strict'), [])
  assert.deepEqual(selectLower(grid, [6], 'strict'), [low])
  assert.deepEqual(grid, evidence(low, high))
})

function regular() {
  const beats = Array.from({ length: 27 }, (_, i) => 0.2 + i * 0.72)
  const notes = Array.from({ length: 128 }, (_, i) => note(48, 0.2 + i * 0.15)).reverse()
  return { version: 1, pedals: [], beats, notes }
}

test('the timing experiment uses actual attacks even when sections return unordered events', () => {
  const p = regular(),
    copy = structuredClone(p)
  const adjusted = regularPulse(p)
  assert.deepEqual(p, copy)
  assert.equal(coverGrid(adjusted).bpm, 100)
  assert.ok(Math.abs(adjusted.beats[0] - 0.2) < 1e-6)
  assert.equal(adjusted.notes, p.notes)
})

test('sparse, changing, triplet and dedicated bass inputs keep their original clock', () => {
  const p = regular()
  const triplets = Array.from({ length: 96 }, (_, i) => note(46, 0.2 + i * 0.2))
  const changing = Array.from({ length: 110 }, (_, i) =>
    note(46, 0.2 + i * 0.15 + Math.max(0, i - 48) * 0.034),
  )
  for (const candidate of [
    { ...p, notes: p.notes.slice(0, 15) },
    { ...p, notes: changing },
    { ...p, beats: Array.from({ length: 32 }, (_, i) => 0.2 + i * 0.6), notes: triplets },
    { ...p, notes: [...p.notes, note(40, 1, 'bass')] },
  ])
    assert.equal(regularPulse(candidate), candidate)
})

test('replaying a grid preserves the worker result and cannot accumulate instrumental answers', () => {
  const input = {
    version: 1,
    pedals: [],
    beats: Array.from({ length: 26 }, (_, i) => i * 0.5),
    notes: [note(68, 0, 'lead'), note(40, 0, 'bass'), note(50, 3), note(72, 6, 'lead'), note(43, 6, 'bass')],
  }
  const seed = {
    title: 'Study',
    composer: '',
    adaptive: true,
    recordingType: 'mix',
    notes: [],
    bpm: 100,
    beats: 4,
  }
  const grid = coverGrid(input)
  const before = structuredClone(grid.bass)
  const { score, diagnostics } = scoreCoverGrid(seed, grid, 'librosa')
  assert.equal(
    score.notes.some((n) => n.pitch === 50 && n.staff === 2),
    true,
  )
  assert.deepEqual(pianoCover(seed, input), { score, diagnostics })
  assert.deepEqual(grid.bass, before)
})
