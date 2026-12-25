import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { catalog } from '../lib/catalog.ts'
import { measureMap } from '../lib/measures.ts'
import { practiceAudio } from '../lib/piano.ts'

test('each engraving maps all of its bars to playable times inside the piece', async () => {
  for (const piece of catalog) {
    const { pages, timeline } = measureMap(piece.id, 'pages')
    const { notes, bpm } = JSON.parse(await readFile('private/scores/' + piece.id + '.json', 'utf8'))
    const end = (Math.max(...notes.map(([start, , length]) => start + length)) * 60) / (8 * bpm)
    assert.equal(pages.length, piece.pages)
    const bars = pages.flat()
    assert.equal(new Set(timeline.map((t) => t.bar)).size, bars.length)
    for (const [i, event] of timeline.entries()) {
      assert.ok(event.start >= 0 && event.start < end, piece.id)
      if (i) assert.ok(event.start > timeline[i - 1].start)
      assert.equal(bars[event.bar - 1].bar, event.bar)
    }
    const alternate = measureMap(piece.id, piece.freeLetterPdf ? 'letter' : 'excerpt').pages.flat()
    if (piece.freeLetterPdf)
      assert.deepEqual(
        alternate.map((b) => b.start),
        bars.map((b) => b.start),
      )
    else assert.ok(alternate.length && alternate.every((b) => b.start < 30))
    for (const { left, right, top, bottom } of [...bars, ...alternate]) {
      assert.ok(0 <= left && left < right && right <= 100)
      assert.ok(0 <= top && top < bottom && bottom <= 100)
    }
  }
})

test('pickup, short ending and repeated sections stay in time', () => {
  const elise = measureMap('fur-elise', 'letter').pages.flat()
  assert.equal(elise[0].number, 0)
  assert.equal(elise[1].start, 1.25)
  assert.ok(Math.abs(elise[9].start - (104 * 60) / (8 * 72)) < 0.0001)
  assert.equal(elise[12].number, 11)
  const rag = measureMap('maple-leaf-rag', 'pages').timeline
  assert.equal(rag.length, 144)
  assert.deepEqual(
    rag.slice(15, 17).map((t) => t.bar),
    [16, 1],
  )
  const entertainer = measureMap('the-entertainer', 'pages').timeline
  assert.equal(entertainer.length, 152)
  assert.deepEqual(
    entertainer.slice(19, 21).map((t) => t.bar),
    [20, 5],
  )
})

test('sampled piano preserves attack time, release and the requested playback cap', async () => {
  const blob = await practiceAudio(
    { bpm: 60, notes: [{ pitch: 61, start: 0.2, duration: 0.4, velocity: 0.7 }] },
    1,
  )
  assert.equal(blob.type, 'audio/wav')
  const buffer = await blob.arrayBuffer()
  const rate = new DataView(buffer).getUint32(24, true)
  const samples = new Int16Array(buffer, 44)
  assert.ok(samples.length <= rate)
  assert.ok(samples.slice(0, rate * 0.2).every((x) => x === 0))
  assert.ok(samples.slice(rate * 0.2, rate * 0.4).some((x) => Math.abs(x) > 10000))
  assert.ok(samples.slice(rate * 0.6).some((x) => Math.abs(x) > 100))
  assert.ok(samples.slice(-50).every((x) => Math.abs(x) < 10))
})
