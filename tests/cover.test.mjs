import assert from 'node:assert/strict'
import test from 'node:test'
import { inferSections } from '../lib/specialist.ts'
import { pianoCover } from '../lib/piano-cover.ts'
import { coverGrid, coverMelody } from '../lib/cover-timing.ts'
import { stabilizeSinging } from '../lib/cover-vocals.ts'
import { textureFeatures, textureProbabilities } from '../lib/cover-texture.ts'
import { readPerformance } from '../lib/performance.ts'
import { scoreSchema } from '../lib/score-schema.ts'
import { scoreSeconds } from '../lib/tempo.ts'
import { musicXML } from '../lib/musicxml.ts'
import { specialistScore, runPipeline } from '../worker/pipeline.ts'
import { coverEnabled } from '../lib/queue.ts'

const seed = {
  title: 'Study',
  composer: '',
  recordingType: 'mix',
  adaptive: true,
  notes: [],
  bpm: 100,
  beats: 4,
}
const note = (source, pitch, start, duration = 0.4, confidence = 0.9) => ({
  source,
  pitch,
  start,
  duration,
  confidence,
  velocity: 0.8,
})
function example() {
  const notes = [note('lead', 67, 0)]
  for (let i = 1; i < 25; i += 2) {
    const start = i * 0.5
    notes.push(note('lead', i === 5 ? 81 : 69, start), note('lead', 69, start + 0.5))
    if (i === 9 || i === 11) continue
    notes.push(note('bass', 41, start, 1))
    if (i === 15) continue
    for (const p of [53, 57, 60])
      notes.push(note('harmony', p, start, 0.45), note('harmony', p, start + 0.5, 0.45))
  }
  return {
    version: 1,
    pedals: [],
    beats: Array.from({ length: 26 }, (_, i) => i * 0.5),
    downbeats: [0.5, 2.5, 4.5, 6.5, 8.5, 10.5],
    notes,
  }
}

test('the packed model and input features match the Python reference probabilities', () => {
  const e = {
    start: 0,
    lead: [{ pitch: 69 }, { pitch: 74 }],
    harmony: [0, 1].flatMap((start) => [53, 57, 60].map((pitch) => ({ start, pitch }))),
    bass: [{ pitch: 41, start: 0 }],
  }
  const row = textureFeatures(e, e, { ...e, lead: [...e.lead, { pitch: 72 }] })
  assert.deepEqual(row, [2, 2, 3, 3, 1, 0, 5, 2, 2, 3, 1, 0, 12, 13, 1, 0, 1, 1])
  const probs = textureProbabilities(row)
  assert.deepEqual(
    Object.values(probs).map((p) => Number(p.toFixed(5))),
    [0.05231, 0.23315, 0.06258, 0.06631, 0.58564],
  )
})

test('Piano Cover preserves the pickup, repeated keys, clear leaps, rests and immutable source', () => {
  const input = example(),
    before = structuredClone(input)
  const { score, diagnostics } = pianoCover(seed, input)
  assert.deepEqual(input, before)
  assert.equal(score.arrangement, 'cover')
  assert.equal(score.pickup, true)
  assert.deepEqual(
    score.notes.filter((n) => n.staff === 1).map((n) => n.pitch),
    input.notes.filter((n) => n.source === 'lead').map((n) => n.pitch),
  )
  assert.equal(diagnostics.model, 'cover-1')
  assert.equal(diagnostics.pass, 'phrase')
  assert.equal(diagnostics.phrases.find((p) => p.start === 18).fallback, 'harmony')
  assert.ok(diagnostics.phrases.some((p) => p.start > 18 && !p.fallback))
  const bass = score.notes.filter((n) => n.staff === 2)
  assert.ok(bass.some((n) => n.pitch !== 41))
  assert.ok(bass.every((n) => n.start >= 16 || n.start + n.duration <= 12))
  assert.deepEqual(
    bass.filter((n) => n.start >= 18 && n.start < 20).map((n) => n.pitch),
    [41],
  )
  assert.ok(!score.chords?.some((n) => n.bar === 4))
  assert.match(musicXML(score), /implicit="yes"/)
})

test('busy melodic attacks leave more space in the bass than a sustained vocal', () => {
  const p = example()
  const vocal = p.notes.filter((n) => n.source === 'lead')
  const band = p.notes.filter((n) => n.source !== 'lead')
  const render = (line) => pianoCover(seed, { ...p, notes: [...band, ...line] }).score.notes
  const busy = render(
    vocal.flatMap((n) => [n, { ...n, pitch: n.pitch + 1, start: n.start + 0.25, duration: 0.2 }]),
  )
  const slow = render(vocal.filter((n, i) => i === 0 || i % 2).map((n) => ({ ...n, duration: 0.85 })))
  const bass = (score) => score.filter((n) => n.staff === 2)
  assert.ok(bass(busy).length < bass(slow).length)
  assert.equal(busy.filter((n) => n.staff === 1).length, 2 * vocal.length)
  assert.equal(bass(busy).length, band.filter((n) => n.source === 'bass').length)
})

test('triple downbeats and a missing pulse preserve measure alignment', () => {
  const p = example()
  p.downbeats = Array.from({ length: 8 }, (_, i) => 0.5 + 1.5 * i)
  p.beats.splice(8, 1)
  const grid = coverGrid(p)
  assert.equal(grid.meter, 3)
  assert.equal(grid.times[8], 4)
  assert.equal(grid.phase, 1)
  const { score } = pianoCover(seed, p)
  assert.equal(score.beats, 3)
  assert.ok(score.pickup)
  assert.match(musicXML(score), /<beats>3<\/beats>/)
})

test('uncertain chords and long bass holds keep their original pitches and releases', () => {
  const p = example()
  p.notes = p.notes.filter((n) => n.source !== 'harmony')
  const first = p.notes.find((n) => n.source === 'bass')
  first.duration = 1.75
  p.notes = p.notes.filter((n) => n.source !== 'bass' || n.start !== 1.5)
  const { score } = pianoCover(seed, p)
  assert.equal(score.arrangement, 'faithful')
  assert.ok(score.notes.every((n) => n.staff === 1 || n.pitch === 41))
  assert.equal(score.notes.find((n) => n.staff === 2).duration, 3.5)
})

test('sparse instrumental bridges retain detected answers without replacing the surrounding cover', () => {
  const p = example()
  p.notes = p.notes.filter((n) => n.source !== 'lead' || n.start < 4.5 || n.start >= 6.5)
  p.notes.push(note('harmony', 73, 5.5))
  const { score } = pianoCover(seed, p)
  assert.equal(score.arrangement, 'cover')
  assert.ok(score.notes.some((n) => n.staff === 1 && n.pitch === 73))
})

test('a confident vocal wins over a competing upper stem, a stable instrumental line survives elsewhere', () => {
  const p = example()
  p.candidates = [note('lead', 82, 0.5), note('lead', 75, 5.5)]
  p.notes = p.notes.filter((n) => n.source !== 'lead' || n.start < 4.5 || n.start >= 6.5)
  const { registered } = coverMelody(coverGrid(p))
  assert.equal(registered.find((n) => n.start === 1).pitch, 69)
  assert.equal(registered.find((n) => n.start === 11).pitch, 75)
  assert.throws(() => readPerformance({ ...p, candidates: [note('bass', 75, 1)] }, 13))
  assert.throws(() => readPerformance({ ...p, downbeats: [1, 0.4] }, 13))
})

test('vibrato collapse preserves detached syllables, slow turns and deliberate octave jumps', () => {
  const rapid = Array.from({ length: 10 }, (_, i) => note('lead', 63 + (i % 2), i * 0.08, 0.08))
  const phrase = [note('lead', 63, 1), note('lead', 63, 1.5), note('lead', 75, 2), note('lead', 63, 2.5)]
  const p = { ...example(), notes: [...rapid, ...phrase] }
  const clean = stabilizeSinging(p)
  assert.equal(clean.notes.length, 5)
  assert.ok(Math.abs(clean.notes[0].duration - 0.8) < 1e-8)
  assert.deepEqual(clean.notes.slice(1), phrase)
  const leap = [
    note('lead', 65, 0, 0.4, 0.95),
    note('lead', 77, 0.4, 0.12, 0.92),
    note('lead', 65, 0.52, 0.3, 0.96),
  ]
  assert.deepEqual(stabilizeSinging({ ...p, notes: leap }).notes, leap)
  const turns = rapid.map((n, i) => ({ ...n, start: i * 0.18, duration: 0.18 }))
  assert.deepEqual(stabilizeSinging({ ...p, notes: turns }).notes, turns)
})

test('section context extends a clipped sustain but never swallows a genuine repeat', async () => {
  const joined = await inferSections(4000, 100, async (offset) => {
    const left = offset === 0
    const notes = left
      ? [note('lead', 66, 18, 3), note('bass', 43, 19.99, 0.7)]
      : [note('lead', 66, 0, 4), note('lead', 66, 3.5, 0.4), note('bass', 43, 1.01, 0.9)]
    return { version: 1, notes, pedals: [], beats: [], candidates: notes.filter((n) => n.source === 'lead') }
  })
  assert.deepEqual(
    joined.notes.map((n) => n.start),
    [18, 19.99, 22.5],
  )
  assert.equal(joined.notes[0].duration, 4.5)
  assert.equal(joined.candidates[0].duration, 4.5)
  assert.equal(joined.notes[2].duration, 0.4)
})

test('an attack heard just outside both sections survives only with matching evidence', async () => {
  const joined = await inferSections(4000, 100, async (offset) => ({
    version: 1,
    notes: offset
      ? [note('lead', 65, 0.99, 0.4)]
      : [note('lead', 65, 20.01, 0.4), note('lead', 67, 20.02, 0.2)],
    pedals: [],
    beats: [],
  }))
  assert.deepEqual(
    joined.notes.map((n) => [n.pitch, n.start]),
    [[65, 19.99]],
  )
})

test('a sustained tempo change reaches printed measures and note playback across the boundary', () => {
  const p = example()
  const time = (t) => Math.min(t, 6.5) + Math.max(0, t - 6.5) * 1.2
  p.beats = p.beats.map(time)
  p.downbeats = p.downbeats.map(time)
  p.notes = p.notes.map((n) => ({
    ...n,
    start: time(n.start),
    duration: time(n.start + n.duration) - time(n.start),
  }))
  const { score } = pianoCover(seed, p)
  assert.equal(score.bpm, 120)
  assert.deepEqual(score.tempos, [{ start: 16, bpm: 100 }])
  assert.equal(scoreSeconds(score, 18), 9.2)
  assert.match(musicXML(score), /<sound tempo="100"/)
  assert.throws(() => scoreSchema.parse({ ...score, tempos: [{ start: 1, bpm: 120 }] }))
  assert.throws(() =>
    scoreSchema.parse({
      ...score,
      tempos: [
        { start: 8, bpm: 120 },
        { start: 4, bpm: 90 },
      ],
    }),
  )
})

test('flag is opt-in and a cover request can neither invoke paid GPT nor run on solo piano', async (t) => {
  for (const [k, v] of Object.entries({
    PIANO_COVER: '0',
    PIANO_SPECIALIST: '1',
    TRANSCRIPTION_V2: '1',
    REVIEW_QUEUE_URL: 'fixture',
  })) {
    const old = process.env[k]
    process.env[k] = v
    t.after(() => {
      if (old === undefined) delete process.env[k]
      else process.env[k] = old
    })
  }
  assert.equal(coverEnabled(), false)
  process.env.PIANO_COVER = '1'
  assert.equal(coverEnabled(), true)
  process.env.PIANO_SPECIALIST = '0'
  assert.equal(coverEnabled(), false)
  const opts = { specialist: 'cover', channels: 1, gpt: false }
  const pcm = new ArrayBuffer(44100 * 2 * 13)
  await assert.rejects(runPipeline(pcm, seed, { ...opts, gpt: true }), /mixed recording/)
  await assert.rejects(runPipeline(pcm, { ...seed, recordingType: 'solo' }, opts), /mixed recording/)
  const raw = { ...example(), notes: example().notes.filter((n) => n.source === 'lead') }
  const fallback = specialistScore(pcm, seed, raw, 'cover', 1)
  assert.equal(fallback.score.arrangement, 'faithful')
  assert.equal(fallback.diagnostics.reason, 'insufficient-evidence')
})
