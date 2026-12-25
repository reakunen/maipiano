import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import createVerovio from 'verovio/wasm'
import { VerovioToolkit } from 'verovio/esm'
import { arrangeScore } from '../lib/arrangement.ts'
import { scoreFile } from '../lib/exports.ts'
import { musicXML } from '../lib/musicxml.ts'
import { playingLevels } from '../lib/score.ts'

// Use existing public-domain editions only. Sources are in private/scores/README.md.
function source(id) {
  const raw = JSON.parse(readFileSync(new URL('../private/scores/' + id + '.json', import.meta.url)))
  return Object.freeze({
    ...raw,
    title: id,
    composer: '',
    notes: Object.freeze(
      raw.notes.map(([s, pitch, d, v, staff]) =>
        Object.freeze({ start: s / 8, pitch, duration: d / 8, velocity: v / 127, staff }),
      ),
    ),
  })
}

const elise = { ...source('fur-elise'), pickup: true }
const lune = source('clair-de-lune')

test('editions are reversible, never add notes and include held keys in the hand span', () => {
  for (const score of [elise, lune]) {
    const originals = new Map(score.notes.map((n) => [n.start + '/' + n.pitch, n]))
    for (const level of playingLevels.slice(0, 2)) {
      const edition = arrangeScore({ ...score, level })
      assert.ok(edition.notes.length > 0 && edition.notes.length < score.notes.length)
      let held = []
      for (const note of edition.notes) {
        const original = originals.get(note.start + '/' + note.pitch)
        assert.ok(original && note.duration > 0 && note.duration <= original.duration)
        assert.equal(note.velocity, original.velocity)
        held = held.filter((n) => n.start + n.duration > note.start)
        held.push(note)
        const left = held.filter((n) => n.staff === 2)
        const right = held.filter((n) => n.staff === 1)
        assert.ok(left.every((bass) => right.every((treble) => bass.pitch <= treble.pitch)))
        const pitches = held.filter((n) => n.staff === note.staff).map((n) => n.pitch)
        assert.ok(pitches.length <= (level === 'Beginner' ? 1 : 3))
        assert.ok(Math.max(...pitches) - Math.min(...pitches) <= 12)
      }
    }
    assert.deepEqual(arrangeScore({ ...score, level: 'Advanced' }).notes, score.notes)
    assert.deepEqual(arrangeScore(score), score)
  }
})

test('a documented pickup shortens both staves, ordinary leading rests are retained', () => {
  const opening = { ...elise, notes: elise.notes.filter((n) => n.start < 3) }
  const xml = musicXML(opening)
  assert.match(xml, /<measure number="0" implicit="yes">/)
  assert.match(xml, /<backup><duration>4<\/duration><\/backup>/)
  assert.match(xml, /<rest\/><duration>4<\/duration><voice>2<\/voice><type>eighth<\/type>/)
  assert.match(xml, /<measure number="1">/)
  const withoutPickup = musicXML({ ...opening, pickup: false })
  assert.doesNotMatch(withoutPickup, /implicit=/)
  assert.match(withoutPickup, /<rest\/><duration>8<\/duration>/)
})

test('all exported editions engrave and balance each staff, including the pickup', async () => {
  const toolkit = new VerovioToolkit(await createVerovio())
  try {
    toolkit.setOptions({ inputFrom: 'musicxml', svgViewBox: true })
    for (const level of playingLevels) {
      const score = {
        ...elise,
        composer: 'Personal upload',
        level,
        notes: elise.notes.filter((n) => n.start < 36),
      }
      const xml = await (await scoreFile(score, 'musicxml')).text()
      assert.equal(xml, musicXML(arrangeScore(score)))
      assert.ok(xml.includes('(' + level + ')'))
      assert.doesNotMatch(xml, /Personal upload/)
      for (const [, measure] of xml.matchAll(/<measure ([\s\S]*?)<\/measure>/g)) {
        const parts = measure.split(/<backup><duration>\d+<\/duration><\/backup>/)
        assert.equal(parts.length, 2)
        for (const staff of parts) {
          const ticks = [...staff.matchAll(/<note>(?!<chord\/>).*?<duration>(\d+)<\/duration>/g)]
          assert.equal(
            ticks.reduce((sum, m) => sum + Number(m[1]), 0),
            measure.includes('implicit') ? 4 : 12,
          )
        }
      }
      assert.equal(xml.match(/<tie type="start"/g)?.length, xml.match(/<tie type="stop"/g)?.length)
      assert.ok(toolkit.loadData(xml))
      assert.match(toolkit.renderToSVG(1), /class="notehead"/)
    }
  } finally {
    toolkit.destroy()
  }
})

test('piano styles change articulation without adding attacks or mutating the recording', () => {
  const original = { ...lune, level: 'Advanced', style: 'Original' }
  const originalNotes = original.notes
  assert.deepEqual(arrangeScore(original).notes, originalNotes)
  for (const style of ['Classical piano', 'Bossa nova']) {
    const result = arrangeScore({ ...original, style })
    assert.equal(result.notes.length, originalNotes.length)
    assert(result.notes.some((note, i) => note.duration < originalNotes[i].duration))
    assert(result.notes.some((note, i) => note.velocity !== originalNotes[i].velocity))
    result.notes.forEach((note, i) => {
      assert.equal(note.pitch, originalNotes[i].pitch)
      assert.equal(note.start, originalNotes[i].start)
      assert(note.duration > 0 && note.duration <= originalNotes[i].duration)
      assert(note.velocity >= 0 && note.velocity <= 1)
    })
    assert.deepEqual(arrangeScore({ ...original, style: 'Original' }).notes, originalNotes)
  }
})
