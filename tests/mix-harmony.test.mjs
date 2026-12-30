import test from 'node:test'
import assert from 'node:assert/strict'
import { mixChords } from '../lib/mix-harmony.ts'
import { musicXML } from '../lib/musicxml.ts'
import { scoreSchema } from '../lib/score-schema.ts'

function isolatedChord(root, third, mixed = false) {
  const frames = Array.from({ length: 8 }, () => {
    const frame = new Float64Array(90)
    frame[60 + root + third] = 0.14
    frame[60 + root + 7] = 0.2
    return frame
  })
  const slots = new Map(
    [0, 2, 4, 6].map((i) => [
      i,
      [{ source: 'bass', pitch: 36 + root + (mixed && i >= 4 ? 5 : 0), confidence: 0.9 }],
    ]),
  )
  return { frames, slots }
}

test('triad labels require multiple observations of the same bass, third and fifth', () => {
  for (const [root, third, kind] of [
    [1, 4, 'major'],
    [6, 3, 'minor'],
  ]) {
    const { frames, slots } = isolatedChord(root, third)
    assert.deepEqual(mixChords(frames, slots, 0), [{ bar: 0, root, kind }])
    assert.equal(mixChords(frames.slice(0, 7), slots, 0), undefined)
    for (const frame of frames) frame[60 + root + 7 - third] = 0.14
    assert.equal(mixChords(frames, slots, 0), undefined)
    for (const frame of frames) frame[60 + root + 7] = 0
    assert.equal(mixChords(frames, slots, 0), undefined)
  }
  const { frames, slots } = isolatedChord(0, 3, true)
  assert.equal(mixChords(frames, slots, 0), undefined)
})

test('mix charts spell chords in key and beam even runs without affecting the piano part', () => {
  const score = scoreSchema.parse({
    title: 'Exercise',
    composer: '',
    recordingType: 'mix',
    bpm: 100,
    beats: 4,
    fifths: -5,
    notes: Array.from({ length: 8 }, (_, i) => ({
      pitch: 61,
      staff: 1,
      start: i / 2,
      duration: 0.5,
      velocity: 0.6,
    })),
    chords: [{ bar: 0, root: 1, kind: 'major' }],
  })
  const xml = musicXML(score)
  assert.match(xml, /<root-step>D<\/root-step><root-alter>-1<\/root-alter>/)
  assert.equal(xml.match(/<harmony /g).length, 1)
  assert.equal(xml.match(/<pitch>/g).length, 8)
  assert.equal(xml.match(/>begin<\/beam>/g).length, 2)
  assert.equal(xml.match(/>continue<\/beam>/g).length, 4)
  const gap = musicXML({ ...score, notes: score.notes.filter((n) => n.start !== 1) })
  assert.equal(gap.match(/>continue<\/beam>/g).length, 2)
  const plain = musicXML({ ...score, recordingType: 'solo', chords: undefined })
  assert.doesNotMatch(plain, /<harmony /)
  assert.equal(plain.match(/>begin<\/beam>/g).length, 4)
  assert.equal(
    scoreSchema.safeParse({ ...score, chords: [{ bar: 0, root: -1, kind: 'invalid' }] }).success,
    false,
  )
})

test('a continuing chord still needs a winning third in the new bar', () => {
  const { frames, slots } = isolatedChord(0, 3)
  const next = isolatedChord(0, 3).frames
  for (const [i, bass] of [...slots]) slots.set(i + 8, bass)
  for (const frame of next) frame[64] = 0.13
  assert.equal(mixChords(next, slots, 0), undefined)
  assert.equal(mixChords([...frames, ...next], slots, 0).length, 2)
  for (const frame of next) frame[64] = 0.14
  assert.equal(mixChords([...frames, ...next], slots, 0).length, 1)
})
