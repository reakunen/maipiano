import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { editorCopy, editorHistory, revise, startHistory } from '../lib/score-editor.ts'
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

test('score history restores the selected note after deletion and branches after a new edit', () => {
  const score = editorCopy(source)
  const index = score.notes.length - 1
  const selected = editorHistory(startHistory(score), { type: 'select', index })
  assert.equal(selected.past.length, 0)
  const removed = editorHistory(selected, { type: 'edit', revision: revise(score, index, null) })
  assert.equal(removed.current.selected, index - 1)
  const restored = editorHistory(removed, { type: 'undo' })
  assert.equal(restored.current.notes, score.notes)
  assert.equal(restored.current.selected, index)
  assert.deepEqual(editorHistory(restored, { type: 'redo' }), removed)
  const reselected = editorHistory(restored, { type: 'select', index: 0 })
  assert.equal(reselected.future.length, 1)
  const revised = editorHistory(reselected, { type: 'edit', revision: revise(score, 0, { staff: 2 }) })
  assert.equal(revised.future.length, 0)
  assert.equal(editorHistory(revised, { type: 'redo' }), revised)
})

test('editing a title groups typing into one step and native text undo preserves score redo', () => {
  const score = editorCopy(source)
  const initial = startHistory(score)
  const typed = editorHistory(initial, { type: 'title', value: 'S' })
  const renamed = editorHistory(typed, { type: 'title', value: 'Study' })
  const committed = editorHistory(renamed, { type: 'finishTitle' })
  assert.equal(committed.current.title, 'Study')
  assert.equal(committed.past.length, 1)
  const undone = editorHistory(committed, { type: 'undo' })
  assert.equal(undone.current.title, score.title)
  const cleared = editorHistory(undone, { type: 'title', value: '' })
  const reverted = editorHistory(cleared, { type: 'title', value: score.title })
  const blurred = editorHistory(reverted, { type: 'finishTitle' })
  assert.equal(blurred.past.length, 0)
  assert.deepEqual(editorHistory(blurred, { type: 'redo' }), committed)
})
