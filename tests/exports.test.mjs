import assert from 'node:assert/strict'
import test from 'node:test'
import createVerovio from 'verovio/wasm'
import { VerovioToolkit } from 'verovio/esm'
import { musicXML } from '../lib/musicxml.ts'
import { renderMp3 } from '../lib/piano.ts'

const heldNote = { pitch: 61, start: 0, duration: 5, velocity: 0.6 }
const score = {
  title: 'Test <A> & B',
  composer: 'Test',
  bpm: 120,
  beats: 4,
  notes: [heldNote],
}

test('spells pitches for the key and ties through barlines on a grand staff', () => {
  const xml = musicXML({ ...score, fifths: -5 })
  assert.match(xml, /Test &lt;A&gt; &amp; B/)
  assert.match(xml, /<step>D<\/step><alter>-1<\/alter><octave>4<\/octave>/)
  assert.match(xml, /<staves>2<\/staves>/)
  assert.equal(xml.match(/<measure /g)?.length, 2)
  assert.equal(xml.match(/<tie type="start"/g)?.length, 1)
  assert.equal(xml.match(/<tie type="stop"/g)?.length, 1)
  assert.equal(xml.match(/<rest measure="yes"/g)?.length, 2)
})

test('places a chord on the selected staff and keeps independent releases', () => {
  const xml = musicXML({
    ...score,
    beats: 9,
    denominator: 8,
    notes: [
      { ...heldNote, duration: 0.125, staff: 2 },
      { ...heldNote, pitch: 65, duration: 4.5, staff: 2 },
    ],
  })
  assert.match(xml, /<time><beats>9<\/beats><beat-type>8<\/beat-type><\/time>/)
  assert.match(xml, /<rest measure="yes"\/>.*<staff>1<\/staff>/)
  assert.match(xml, /<chord\/>.*<type>32nd<\/type><staff>2<\/staff>/)
  assert.equal(xml.match(/<measure /g)?.length, 1)
  assert.equal(xml.match(/<tie type="start"/g)?.length, xml.match(/<tie type="stop"/g)?.length)
})

test('the engraving engine accepts the generated score', async () => {
  const toolkit = new VerovioToolkit(await createVerovio())
  try {
    toolkit.setOptions({ inputFrom: 'musicxml', svgViewBox: true })
    assert.ok(toolkit.loadData(musicXML(score)))
    assert.equal(toolkit.getPageCount(), 1)
    assert.match(toolkit.renderToSVG(1), /class="notehead"/)
  } finally {
    toolkit.destroy()
  }
})

test('MP3 preview respects its time cap and produces a valid MPEG-1 header', async () => {
  const mp3 = await renderMp3(score, 1)
  const header = new Uint8Array(await mp3.slice(0, 2).arrayBuffer())
  assert.equal(mp3.type, 'audio/mpeg')
  assert.equal(header[0], 0xff)
  assert.equal(header[1] & 0xfe, 0xfa)
  // 128 kbps mono plus encoder delay
  assert.ok(mp3.size >= 16000 && mp3.size < 18000)
})
