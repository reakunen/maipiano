import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import * as tf from '@tensorflow/tfjs'
import { detect } from '../lib/detection.ts'
import { compare } from './score-metrics.mjs'

const root = process.argv[2]
const json = async (name) => JSON.parse(await readFile(resolve(root, name), 'utf8'))
const controls = await json('controls.json')
const model = tf.loadGraphModel('https://local.invalid/model.json', {
  fetchFunc: async (url) => {
    const asset = new URL(url).pathname.slice(1)
    if (!['model.json', 'group1-shard1of1.bin'].includes(asset)) throw Error('Invalid model asset')
    return new Response(await readFile(resolve('private/model', asset)))
  },
})
await model
const beatEvents = (times) => times.map((start) => ({ pitch: 1, start, duration: 0.1 }))
for (const c of controls) {
  const name = c.file.replace('.pcm', '')
  const result = await json(name + '.ablation.json')
  const bass = c.notes.filter((n) => n.staff === 2)
  const melody = c.notes.filter((n) => n.staff === 1)
  const scores = {}
  for (const k of ['librosa', 'beatThis', 'downbeats']) {
    scores[k] = compare(beatEvents(k === 'downbeats' ? c.downbeats : c.beats), beatEvents(result[k])).onsetF1
  }
  for (const key of ['htdemucs', 'htdemucs_6s']) {
    const data = new Uint8Array(await readFile(resolve(root, name + '-' + key + '.bass')))
    const audio = new Float32Array(data.buffer)
    const start = performance.now()
    const basic = await detect(audio, model, () => {})
    scores[key] = {
      basicSeconds: (performance.now() - start) / 1000,
      basic: compare(bass, basic),
      pyin: compare(bass, result[key + '-bass']),
      refined: compare(bass, result[key + '-refined']),
      upper: compare(melody, result[key + '-upper']),
      isolated: compare(melody, result[key + '-tiny']),
    }
  }
  console.log(JSON.stringify({ name, costs: result.costs, maxRSS: result.maxRSS, scores }))
}
;(await model).dispose()

if (process.argv.includes('--history')) {
  const rows = (await readFile(new URL('./cover-history.tsv', import.meta.url), 'utf8'))
    .trim()
    .split('\n')
    .slice(1)
  const reports = await Promise.all(rows.map((row) => json(row.split('\t')[0] + '.ablation.json')))
  const total = (fn) => reports.reduce((sum, r) => sum + fn(r), 0)
  const seconds = total((r) => r.seconds)
  const history = { clips: reports.length, seconds }
  for (const key of [
    'htdemucs',
    'htdemucs_6s',
    'htdemucs-tiny',
    'htdemucs_6s-tiny',
    'htdemucs_6s-full',
    'htdemucs-bass',
    'htdemucs_6s-bass',
  ]) {
    history[key] = { secondsPerMinute: (60 * total((r) => r.costs[key])) / seconds }
    if (reports[0][key]) history[key].clipsWithNotes = total((r) => Number(r[key].length > 0))
  }
  console.log(JSON.stringify(history))
}
