// Store local detections once so each candidate sees the exact same sections.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { infer, inferenceEndpoint, inferSections } from '../lib/specialist.ts'

const root = resolve(process.argv[2])
if (process.env.PIANO_MODEL_ARN || inferenceEndpoint()?.endpoint.hostname !== '127.0.0.1')
  throw Error('Use the local inference service')
const inputs = JSON.parse(readFileSync(resolve(root, 'keyboard.json'), 'utf8'))
for (const c of inputs) {
  if (c.authorized !== true || !/^\d+\.pcm$/.test(c.file) || c.channels !== 1)
    throw Error('Expected a generated keyboard study')
  const pcm = new Uint8Array(readFileSync(resolve(root, c.file))).buffer
  const digest = createHash('sha256').update(new Uint8Array(pcm)).digest('hex')
  const cache = resolve(root, digest + '-1-cover.json')
  if (existsSync(cache)) continue
  const sections = []
  await inferSections(pcm.byteLength / 2, 44100, async (offset, length) => {
    const p = await infer(pcm.slice(offset * 2, (offset + length) * 2), 'cover', 44100, 1)
    sections.push({ offset, length, p })
    return p
  })
  writeFileSync(cache, JSON.stringify(sections), { mode: 0o600, flag: 'wx' })
  console.log(c.id, sections.length, 'sections')
}
