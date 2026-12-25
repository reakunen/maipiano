import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { editorCopy, revise } from '../lib/score-editor.ts'
import { musicXML } from '../lib/musicxml.ts'
import { arrangeScore } from '../lib/arrangement.ts'

const raw = JSON.parse(readFileSync('private/scores/fur-elise.json'))
const source = {
  ...raw,
  title: 'Für Elise',
  composer: 'Beethoven',
  pickup: true,
  level: 'Beginner',
  notes: raw.notes.map(([s, pitch, d, v, staff]) => ({
    start: s / 8,
    pitch,
    duration: d / 8,
    velocity: v / 127,
    staff,
  })),
}

test('editing an edition preserves its selected reduction and the original detections', () => {
  const before = structuredClone(source)
  const score = editorCopy(source)
  assert.deepEqual(score.notes, arrangeScore(source).notes)
  assert.equal(score.level, undefined)
  const revision = revise(score, 0, { pitch: score.notes[0].pitch + 1 })
  assert.notEqual(revision.notes[0].pitch, score.notes[0].pitch)
  assert.deepEqual(before, source)
  assert.throws(() => revise(score, 0, { start: -1 }), /limits/)
  assert.throws(() => revise(score, 0, { pitch: 128 }), /pitch/)
  assert.throws(
    () => revise(score, 0, { pitch: score.notes[1].pitch, start: score.notes[1].start }),
    /overlaps/,
  )
  assert.throws(() => revise({ ...score, notes: [score.notes[0]] }, 0, null), /at least one/)
})

test('editor-only identifiers point tied note segments to their original attack', () => {
  const score = editorCopy({ ...source, level: 'Advanced' })
  const xml = musicXML(score, true)
  const ids = [...xml.matchAll(/<note id="(mp-(\d+)(?:-\d+)?)"/g)]
  assert(ids.length > score.notes.length)
  assert.equal(new Set(ids.map((m) => m[1])).size, ids.length)
  assert.equal(new Set(ids.map((m) => m[2])).size, score.notes.length)
  assert.equal(xml.replace(/ id="mp-\d+(?:-\d+)?"/g, ''), musicXML(score))
})
