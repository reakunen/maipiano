import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compare, scoreMetrics, handConflicts, invalidMeasures } from '../scripts/score-metrics.mjs'
import { musicXML } from '../lib/musicxml.ts'

const note = (pitch, staff, start = 0) => ({ pitch, staff, start, duration: 1, velocity: 0.6 })
const score = (...notes) => ({ title: 'Test', composer: '', bpm: 120, beats: 4, notes })

test('score comparison holds a fixed audio origin, converts quarter beats and penalizes extras', () => {
  const ref = [{ pitch: 60, start: 0.75, duration: 0.5 }]
  const s = score(note(60, 1, 1), note(60, 1, 2))
  const result = scoreMetrics(ref, s, 0.25)
  assert.equal(result.hits, 1)
  assert.equal(result.extra, 1)
  assert.equal(result.precision, 0.5)
  assert.equal(result.recall, 1)
  assert.equal(result.offsetF1, 2 / 3)
  assert.equal(result.melody, undefined)
  assert.equal(scoreMetrics(ref, s).hits, 0)
  assert.equal(scoreMetrics(ref, undefined).missed, 1)
})

test('outer voices separate hand assignment, inner chord notes and octave errors', () => {
  const ref = [note(72, 1), note(64, 1), note(50, 2), note(55, 2)]
  const result = scoreMetrics(ref, score(note(84, 1), note(64, 1), note(50, 2)))
  assert.equal(result.hits, 2)
  assert.equal(result.melody.hits, 0)
  assert.equal(result.melody.missed, 1)
  assert.equal(result.melodyPitchClass.onsetF1, 1)
  assert.equal(result.octaveErrors, 1)
  assert.equal(result.bass.onsetF1, 1)
  assert.equal(result.bass.offsetF1, 0)
  assert.equal(scoreMetrics(ref, score(note(72, 2))).melody.hits, 0)
})

test('unassigned notes use printed staves and tied segments count once', () => {
  const ref = [note(48, 2), note(72, 1)]
  const result = scoreMetrics(ref, score(note(48), { ...note(72), duration: 5 }))
  assert.equal(result.melody.onsetF1, 1)
  assert.equal(result.bass.onsetF1, 1)
})

test('one detection cannot cover two close attacks of the same pitch', () => {
  const result = compare([note(60, 1, 0.08), note(60, 1)], [note(60, 1, 0.04)])
  assert.equal(result.hits, 1)
  assert.equal(result.missed, 1)
  assert.equal(result.extra, 0)
  assert.equal(compare([], []), null)
})

test('rest intrusion counts a chord once and skips brief articulation gaps', () => {
  const ref = [note(60, 1), note(61, 1, 2), note(62, 1, 3.1)]
  const result = scoreMetrics(ref, score(note(60, 1), note(61, 1, 2.5), note(62, 1, 2.5)))
  assert.equal(result.melodyRests.gaps, 1)
  assert.ok(Math.abs(result.melodyRests.seconds - 0.9) < 1e-8)
  assert.equal(result.melodyRests.filled, 0.5)
  assert.equal(result.meanMelodyReleaseError, 0.5)
})

test('cover checks count held spans, crossings and repeated keys until release', () => {
  assert.equal(handConflicts([note(48, 2), note(60, 2), note(72, 1)]), 0)
  assert.equal(handConflicts([note(48, 2), note(61, 2, 0.5)]), 1)
  assert.equal(handConflicts([note(60, 1), note(62, 2, 0.5)]), 1)
  assert.equal(handConflicts([note(60, 2), note(59, 1, 0.5)]), 1)
  assert.equal(handConflicts([note(60, 1), note(60, 1, 0.5)]), 1)
  assert.equal(handConflicts([note(60, 1), note(60, 1, 1)]), 0)
})

test('both printed hands need complete measures, including rests but excluding chord tones', () => {
  const xml = musicXML(score(note(48, 2), note(55, 2), note(72, 1)))
  assert.equal(invalidMeasures(xml), 0)
  assert.equal(invalidMeasures(xml.replace(/<duration>\d+<\/duration>/, '<duration>999</duration>')), 1)
  assert.equal(invalidMeasures(xml.replace('<backup>', '<backup-missing>')), 1)
  assert.throws(() => invalidMeasures(''), /Empty MusicXML/)
})
