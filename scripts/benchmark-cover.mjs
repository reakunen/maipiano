// Compare the two specialist requests through the same sectioning, scoring
// and export code as paid jobs. Never contacts AWS, a payment provider or GPT.
import { createHash, randomInt } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { arrangeScore } from '../lib/arrangement.ts'
import { resolveLevel } from '../lib/adaptive-level.ts'
import { infer, inferenceEndpoint, inferSections } from '../lib/specialist.ts'
import { readPerformance } from '../lib/performance.ts'
import { renderRevision } from '../lib/server-exports.ts'
import { renderMp3 } from '../lib/piano.ts'
import { scoreSeconds } from '../lib/tempo.ts'
import { specialistScore } from '../worker/pipeline.ts'
import { compare, scoreMetrics, invalidMeasures, handConflicts } from './score-metrics.mjs'

const [manifest, directory, flag] = process.argv.slice(2)
const replay = flag === '--replay'
if (!manifest || !directory || (flag && !replay))
  throw Error('Pass manifest, output directory and optionally --replay.')
if (!replay && (process.env.PIANO_MODEL_ARN || inferenceEndpoint()?.endpoint.hostname !== '127.0.0.1'))
  throw Error('Start the local inference service first.')
const reference = z.object({
  staff: z.union([z.literal(1), z.literal(2)]),
  pitch: z.int().min(21).max(108),
  start: z.number().nonnegative(),
  duration: z.number().positive(),
})
const cases = z
  .array(
    z.object({
      authorized: z.literal(true),
      file: z.string().min(1),
      channels: z.union([z.literal(1), z.literal(2)]),
      notes: z.array(reference).min(1).optional(),
    }),
  )
  .min(1)
  .parse(JSON.parse(await readFile(manifest, 'utf8')))
await mkdir(directory, { recursive: true, mode: 0o700 })
const save = (name, content) => writeFile(resolve(directory, name), content, { mode: 0o600 })
const reports = []
for (const [index, c] of cases.entries()) {
  const pcm = new Uint8Array(await readFile(resolve(dirname(manifest), c.file))).buffer
  const stride = 2 * c.channels
  const frames = pcm.byteLength / stride
  if (
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > 44100 * 300 ||
    c.notes?.some((n) => n.start + n.duration > frames / 44100 + 0.05)
  )
    throw Error('Invalid clip ' + index)
  const digest = createHash('sha256').update(new Uint8Array(pcm)).digest('hex')
  const order = randomInt(2) ? ['A', 'B'] : ['B', 'A']
  const draft = {
    title: 'Study ' + (index + 1),
    composer: '',
    recordingType: 'mix',
    adaptive: true,
    bpm: 100,
    beats: 4,
    notes: [],
  }
  for (const route of ['arrange', 'cover']) {
    const base = index + 1 + '-' + order.shift()
    const cache = resolve(directory, digest + '-' + c.channels + '-' + route + '.json')
    const sections = replay ? JSON.parse(await readFile(cache, 'utf8')) : []
    const start = performance.now()
    const raw = await inferSections(frames, 44100, async (offset, length) => {
      if (replay)
        return readPerformance(
          sections.find((s) => s.offset === offset && s.length === length)?.p,
          length / 44100,
        )
      const p = await infer(pcm.slice(offset * stride, (offset + length) * stride), route, 44100, c.channels)
      sections.push({ offset, length, p })
      return p
    })
    if (!replay) await writeFile(cache, JSON.stringify(sections), { mode: 0o600 })
    const { score, diagnostics } = specialistScore(pcm, draft, raw, route, c.channels)
    const elapsed = (performance.now() - start) / 1000
    const revision = resolveLevel(score)
    const printed = arrangeScore(revision)
    const files = await renderRevision(revision)
    for (const [ext, bytes] of Object.entries(files)) await save(base + '.' + ext, bytes)
    for (const staff of [1, 2]) {
      const notes = printed.notes.filter((n) => n.staff === staff)
      const name = base + (staff === 1 ? '-right' : '-left') + '.mp3'
      if (notes.length)
        await save(name, Buffer.from(await (await renderMp3({ ...printed, notes })).arrayBuffer()))
      else await rm(resolve(directory, name), { force: true })
    }
    // The score may contain implicit pickup padding. Align only the first
    // attack, without fitting a time warp or searching for the best F1.
    const offset = c.notes
      ? Math.min(...c.notes.map((n) => n.start)) - scoreSeconds(printed, printed.notes[0].start)
      : 0
    const metrics = c.notes ? scoreMetrics(c.notes, printed, offset) : undefined
    const heard = [...raw.notes.filter((n) => n.source === 'lead'), ...(raw.candidates ?? [])]
    const coverage = c.notes
      ? compare(
          c.notes.filter((n) => n.staff === 1),
          heard,
        )?.recall
      : undefined
    const invalid = invalidMeasures(files.musicxml.toString())
    const violations = handConflicts(printed.notes)
    const report = {
      index,
      route,
      base,
      digest,
      replay,
      seconds: elapsed,
      sections: sections.length,
      diagnostics,
      level: revision.level,
      bpm: revision.bpm,
      tempos: revision.tempos,
      invalid,
      violations,
      coverage,
      metrics,
    }
    reports.push(report)
    console.log(
      index,
      route,
      diagnostics.pass,
      diagnostics.mode,
      elapsed.toFixed(1),
      'seconds',
      metrics?.melody?.onsetF1,
      invalid,
      'invalid measures',
      violations,
      'reach/crossing violations',
    )
    await save('report.json', JSON.stringify(reports, null, 2))
  }
}
