import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import * as tf from '@tensorflow/tfjs'
import { z } from 'zod'
import { detect } from '../lib/detection.ts'
import { infer, inferenceEndpoint, inferSections } from '../lib/specialist.ts'
import { specialistScore } from '../worker/pipeline.ts'
import { clarifyMix } from '../lib/mix.ts'
import { scorePerformance } from '../lib/performance.ts'
import { specialists } from '../lib/notation.ts'
import { quantize } from '../lib/quantize.ts'
import { pianoReduction } from '../lib/recording-type.ts'
import { arrangeScore } from '../lib/arrangement.ts'
import { resolveLevel } from '../lib/adaptive-level.ts'
import { playingLevels } from '../lib/score.ts'
import { compare, scoreMetrics } from './score-metrics.mjs'

const endpoint = inferenceEndpoint()?.endpoint
if (process.env.PIANO_MODEL_ARN || !endpoint || endpoint.hostname !== '127.0.0.1')
  throw new Error('Start the local piano service on 127.0.0.1 first.')
const manifest = process.argv[2]
if (!manifest) throw new Error('Pass --synthetic or a local manifest. See inference/README.md.')
const spec = z
  .array(
    z.object({
      authorized: z.literal(true),
      file: z.string(),
      channels: z.union([z.literal(1), z.literal(2)]),
      route: z.enum(specialists),
      level: z.enum(['Adaptive', ...playingLevels]).default('Adaptive'),
      scoreOffsetSeconds: z.number().min(-30).default(0),
      notes: z
        .array(
          z.object({
            staff: z.union([z.literal(1), z.literal(2)]).optional(),
            pitch: z.int().min(21).max(108),
            start: z.number().nonnegative(),
            duration: z.number().positive(),
          }),
        )
        .min(1),
    }),
  )
  .min(1)
// Isolated calibration tones. These are plumbing checks, never a quality benchmark.
function probes() {
  return [48, 60, 72].map((pitch) => {
    const out = new Int16Array(44100 * 2)
    for (let i = 0; i < 44100; i++) {
      const t = i / 44100,
        phase = 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12) * t
      out[i + 11025] = 12000 * Math.exp(-3 * t) * (Math.sin(phase) + 0.25 * Math.sin(2 * phase))
    }
    return {
      pcm: out.buffer,
      channels: 1,
      route: 'piano',
      level: 'Adaptive',
      scoreOffsetSeconds: 0.25,
      notes: [{ pitch, start: 0.25, duration: 1 }],
    }
  })
}
const cases = manifest === '--synthetic' ? probes() : spec.parse(JSON.parse(await readFile(manifest, 'utf8')))
await tf.ready()
const model = tf.loadGraphModel('https://local.invalid/model.json', {
  fetchFunc: async (url) => {
    const name = new URL(url).pathname.slice(1)
    if (!['model.json', 'group1-shard1of1.bin'].includes(name)) throw new Error('Unknown asset')
    return new Response(await readFile(resolve('private/model', name)))
  },
})
await model
const reports = []
for (const [index, c] of cases.entries()) {
  const pcm = c.pcm ?? new Uint8Array(await readFile(resolve(dirname(manifest), c.file))).buffer
  const frames = pcm.byteLength / (2 * c.channels)
  if (
    !Number.isInteger(frames) ||
    frames < 1 ||
    c.scoreOffsetSeconds >= frames / 44100 ||
    frames > 44100 * 300 ||
    c.notes.some((n) => n.start + n.duration > frames / 44100 + 0.05)
  )
    throw new Error('Invalid clip ' + index)
  const source = new Int16Array(pcm)
  const mono = Float32Array.from({ length: Math.floor(frames / 2) }, (_, i) => {
    let sum = 0
    for (let j = 0; j < 2 * c.channels; j++) sum += source[i * 2 * c.channels + j]
    return sum / (65536 * c.channels)
  })
  const seed = { title: 'Benchmark', composer: '', ...(c.level === 'Adaptive' ? { adaptive: true } : { level: c.level }) }
  const mix = c.route === 'arrange' || c.route === 'cover'
  for (const detector of ['basic', c.route]) {
    const start = performance.now()
    let raw
    try {
      const stride = 2 * c.channels
      raw =
        detector === 'basic'
          ? { notes: await detect(mono, model, () => {}) }
          : await inferSections(frames, 44100, (offset, length) =>
              infer(pcm.slice(offset * stride, (offset + length) * stride), c.route, 44100, c.channels),
            )
    } catch (e) {
      console.error('Case', index, detector, 'failed', e.name)
      process.exitCode = 1
    }
    const detectorMs = performance.now() - start
    const detection = compare(c.notes, raw?.notes ?? [])
    // Use identical detector events for both versions of the mix arrangement.
    const methods = detector === 'arrange' ? ['arrange-raw', 'arrange'] : [detector]
    for (const method of methods) {
      const beforeScore = performance.now()
      let printed, arrangementApplied, diagnostics
      if (raw?.notes.length) {
        try {
          let score
          if (method === 'basic') {
            score = { ...seed, ...quantize(raw.notes) }
            if (c.route !== 'piano') score.notes = pianoReduction(score.notes)
          } else if (method === 'cover') {
            const draft = { ...seed, notes: [], bpm: 100, beats: 4, recordingType: 'mix' }
            const result = specialistScore(pcm, draft, raw, method, c.channels)
            score = result.score
            diagnostics = result.diagnostics
            arrangementApplied = diagnostics.mode === 'cover'
          } else {
            const events =
              method === 'arrange' && c.level !== 'Advanced' ? clarifyMix(raw, pcm, c.channels) : raw
            if (method === 'arrange') arrangementApplied = events !== raw
            score = scorePerformance(seed, events, mix)
          }
          printed = arrangeScore(resolveLevel(score))
        } catch (e) {
          console.error('Case', index, method, 'failed', e.name)
          process.exitCode = 1
        }
      }
      reports.push({
        index,
        goal: c.route,
        method,
        requestedLevel: c.level,
        arrangementApplied,
        diagnostics,
        resolvedLevel: printed?.level,
        seconds: (detectorMs + performance.now() - beforeScore) / 1000,
        printed: printed?.notes.length ?? 0,
        ...detection,
        score: scoreMetrics(c.notes, printed, c.scoreOffsetSeconds),
      })
    }
  }
}
console.log(JSON.stringify({ synthetic: manifest === '--synthetic', reports }, null, 2))
;(await model).dispose()
