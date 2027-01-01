// Replay a frozen set of detector responses through the same worker and
// Adaptive export path. Never align a score to the first reference attack.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { inferSections } from '../lib/specialist.ts'
import { readPerformance } from '../lib/performance.ts'
import { coverGrid } from '../lib/cover-timing.ts'
import { scoreCoverGrid } from '../lib/piano-cover.ts'
import { arrangeScore } from '../lib/arrangement.ts'
import { resolveLevel } from '../lib/adaptive-level.ts'
import { scoreSeconds } from '../lib/tempo.ts'
import { musicXML } from '../lib/musicxml.ts'
import { specialistScore } from '../worker/pipeline.ts'
import { compare, scoreMetrics, handConflicts, invalidMeasures } from '../scripts/score-metrics.mjs'
import { selectLower } from './lower-staff.ts'
import { regularPulse } from './pulse.ts'

const [manifest, weights, directory, renderFile, output] = process.argv.slice(2)
if (!manifest || !weights || !!renderFile !== !!output)
  throw Error(
    'Pass manifest and weights. Optionally add cache folder, one PCM filename and an output folder.',
  )
const model = JSON.parse(readFileSync(weights, 'utf8'))
if (model.version !== 'lower-1' || model.trees?.length !== 32) throw Error('Unexpected staff model')
const root = resolve(manifest, '..')
const selectors = {
  existing: 'existing',
  low: 'low',
  learned: 'learned',
  strict: 'strict',
  pulse: 'existing',
  pulseLow: 'low',
  pulseStrict: 'strict',
  joint: 'learned',
}
const alternatives = Object.keys(selectors)
const draft = {
  title: 'Keyboard study',
  composer: '',
  adaptive: true,
  recordingType: 'mix',
  notes: [],
  bpm: 100,
  beats: 4,
}
const rows = []

async function render(revision, printed, name) {
  const { renderRevision } = await import('../lib/server-exports.ts')
  const { renderMp3 } = await import('../lib/piano.ts')
  const files = await renderRevision(revision)
  if (files.musicxml.toString() !== musicXML(printed)) throw Error('Export changed the evaluated score')
  for (const staff of [1, 2]) {
    const notes = printed.notes.filter((n) => n.staff === staff)
    if (notes.length)
      files[(staff === 1 ? 'right' : 'left') + '.mp3'] = Buffer.from(
        await (await renderMp3({ ...printed, notes })).arrayBuffer(),
      )
  }
  mkdirSync(output, { recursive: true, mode: 0o700 })
  for (const [ext, bytes] of Object.entries(files))
    writeFileSync(resolve(output, name + '.' + ext), bytes, { mode: 0o600, flag: 'wx' })
}

for (const c of JSON.parse(readFileSync(manifest, 'utf8'))) {
  if (
    c.authorized !== true ||
    ![1, 2].includes(c.channels) ||
    basename(c.file) !== c.file ||
    !c.file.endsWith('.pcm')
  )
    throw Error('Expected an authorized local study')
  const pcm = new Uint8Array(readFileSync(resolve(root, c.file))).buffer
  const frames = pcm.byteLength / (2 * c.channels)
  if (!Number.isInteger(frames) || frames <= 0 || frames > 44100 * 300) throw Error('Invalid study length')
  const digest = createHash('sha256').update(new Uint8Array(pcm)).digest('hex')
  const file = resolve(directory ?? root, digest + '-' + c.channels + '-cover.json')
  const sections = JSON.parse(readFileSync(file, 'utf8'))
  const raw = await inferSections(frames, 44100, async (offset, length) => {
    const section = sections.find((s) => s.offset === offset && s.length === length)
    return readPerformance(section?.p, length / 44100)
  })
  const ref = new Map()
  for (const n of c.notes ?? []) {
    if (n.staff === 2 && n.pitch < (ref.get(n.start)?.pitch ?? Infinity)) ref.set(n.start, n)
  }
  const results = {}
  for (const name of alternatives) {
    let selected, offset
    function replay(source, evidence) {
      const tagged = { ...evidence, notes: evidence.notes.map((n) => ({ ...n, original: n })) }
      const adjusted = name !== selectors[name] ? regularPulse(tagged) : tagged
      const grid = coverGrid(adjusted)
      if (!grid) throw Error('Missing beat grid in ' + c.file)
      selected = selectLower(grid, model.trees, selectors[name])
      const result = scoreCoverGrid(
        source,
        { ...grid, bass: selected },
        evidence.downbeats ? 'beat-this' : 'librosa',
      )
      if (!result) return
      // Anchor playback at the first observed pulse. Extrapolating the
      // first noisy inter-beat gap over a padded pickup biases every attack.
      const { origin, score, diagnostics } = result
      offset = grid.times[0] - scoreSeconds(score, -origin)
      return { score, diagnostics }
    }
    const args = [pcm, draft, raw, 'cover', c.channels]
    const { score, diagnostics } = specialistScore(...args, replay)
    if (name === 'existing') {
      const original = specialistScore(...args)
      if (!isDeepStrictEqual(score, original.score) || !isDeepStrictEqual(diagnostics, original.diagnostics))
        throw Error('Replay differs from unmodified worker')
    }
    const revision = resolveLevel(score)
    const printed = arrangeScore(revision)
    // A different fallback pass has no cover-grid origin. Report it without
    // making up an alignment or treating absent metrics as a successful score.
    const timed =
      c.notes && diagnostics.pass === 'phrase' ? scoreMetrics(c.notes, printed, offset) : undefined
    const hand = (staff) => printed.notes.filter((n) => n.staff === staff).length
    results[name] = {
      selected: selected.length,
      evidence: ref.size
        ? compare(
            [...ref.values()],
            selected.map((n) => n.original),
          )
        : undefined,
      pass: diagnostics.pass,
      mode: diagnostics.mode,
      reason: diagnostics.reason,
      level: revision.level,
      bpm: revision.bpm,
      meter: revision.beats,
      tempos: revision.tempos ?? [],
      pickup: !!revision.pickup,
      offset: timed ? offset : undefined,
      right: hand(1),
      left: hand(2),
      invalid: invalidMeasures(musicXML(printed)),
      conflicts: handConflicts(printed.notes),
      bass: timed?.bass,
      melody: timed?.melody,
      octaves: timed?.octaveErrors,
      melodyRests: timed?.melodyRests,
      bassRests: timed?.bassRests,
    }
    if (renderFile === c.file && ['existing', 'pulseLow', 'pulseStrict', 'joint'].includes(name))
      await render(revision, printed, name)
  }
  rows.push({ file: c.file, group: c.group, expectedBpm: c.bpm, digest, sections: sections.length, results })
}
if (!rows.length || (renderFile && !rows.some((row) => row.file === renderFile)))
  throw Error('Study not found')

// Use the same works for every comparison, including when only one method
// falls back. Record all fallbacks and empty hands in the per-work output.
function pooled(name, key) {
  const comparable = rows.filter((row) => alternatives.every((k) => row.results[k][key]))
  if (!comparable.length) return
  const sum = (field) => comparable.reduce((s, row) => s + row.results[name][key][field], 0)
  const hits = sum('hits'),
    missed = sum('missed'),
    extra = sum('extra')
  return {
    works: comparable.length,
    hits,
    missed,
    extra,
    precision: hits / (hits + extra || 1),
    recall: hits / (hits + missed || 1),
    onsetF1: (2 * hits) / (2 * hits + extra + missed || 1),
  }
}
const summary = {}
for (const name of alternatives) {
  const all = rows.map((row) => row.results[name])
  summary[name] = {
    fallbacks: all.filter((r) => r.pass !== 'phrase').length,
    missingHand: all.filter((r) => !r.left || !r.right).length,
    invalid: all.reduce((s, r) => s + r.invalid, 0),
    conflicts: all.reduce((s, r) => s + r.conflicts, 0),
    evidence: pooled(name, 'evidence'),
    bass: pooled(name, 'bass'),
    melody: pooled(name, 'melody'),
  }
}
console.log(JSON.stringify({ summary, rows }, null, 2))
