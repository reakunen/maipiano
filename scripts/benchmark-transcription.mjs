import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import * as tf from '@tensorflow/tfjs'
import { z } from 'zod'
import { detect } from '../lib/detection.ts'
import { infer, inferenceEndpoint } from '../lib/specialist.ts'
import { scorePerformance } from '../lib/performance.ts'
import { specialists } from '../lib/notation.ts'
import { quantize } from '../lib/quantize.ts'
import { pianoReduction } from '../lib/recording-type.ts'
import { arrangeScore } from '../lib/arrangement.ts'

const endpoint = inferenceEndpoint()?.endpoint
if (!endpoint || endpoint.hostname !== '127.0.0.1')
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
      notes: z
        .array(
          z.object({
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
    return { pcm: out.buffer, channels: 1, route: 'piano', notes: [{ pitch, start: 0.25, duration: 1 }] }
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
// Ordered one-to-one matches per key, with 50 ms onset tolerance.
function compare(reference, detected) {
  const keys = new Map()
  for (const note of [...detected].sort((a, b) => a.start - b.start)) {
    if (!keys.has(note.pitch)) keys.set(note.pitch, [])
    keys.get(note.pitch).push(note)
  }
  let hits = 0,
    offsets = 0
  for (const n of reference.slice().sort((a, b) => a.start - b.start)) {
    const q = keys.get(n.pitch)
    while (q?.length && q[0].start < n.start - 0.05) q.shift()
    if (q?.length && q[0].start <= n.start + 0.05) {
      const hit = q.shift()
      hits++
      if (Math.abs(hit.start + hit.duration - n.start - n.duration) <= Math.max(0.05, n.duration * 0.2))
        offsets++
    }
  }
  return {
    precision: hits / (detected.length || 1),
    recall: hits / reference.length,
    onsetF1: (2 * hits) / (reference.length + detected.length),
    offsetF1: (2 * offsets) / (reference.length + detected.length),
  }
}
const reports = []
for (const [index, c] of cases.entries()) {
  const pcm = c.pcm ?? new Uint8Array(await readFile(resolve(dirname(manifest), c.file))).buffer
  const frames = pcm.byteLength / (2 * c.channels)
  if (
    !Number.isInteger(frames) ||
    frames < 1 ||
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
  for (const method of ['basic', c.route]) {
    const start = performance.now()
    let events = [],
      printed = 0
    try {
      const seed = { title: 'Benchmark', composer: '', level: 'Intermediate' }
      let score
      if (method === 'basic') {
        events = await detect(mono, model, () => {})
        score = { ...seed, ...quantize(events) }
        if (c.route !== 'piano') score.notes = pianoReduction(score.notes)
      } else {
        const p = await infer(pcm, c.route, 44100, c.channels)
        events = p.notes
        if (events.length) score = scorePerformance(seed, p, c.route === 'arrange')
      }
      if (score) printed = arrangeScore(score).notes.length
    } catch (e) {
      console.error('Case', index, method, 'failed', e.name)
      process.exitCode = 1
    }
    reports.push({
      index,
      goal: c.route,
      method,
      seconds: (performance.now() - start) / 1000,
      printed,
      ...compare(c.notes, events),
    })
  }
}
console.log(JSON.stringify({ synthetic: manifest === '--synthetic', reports }, null, 2))
;(await model).dispose()
