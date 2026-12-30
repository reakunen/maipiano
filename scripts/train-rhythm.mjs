// Fit P(written length | inter-onset interval, beat position) from the public-domain
// editions documented in private/scores/README.md. No audio or personal scores.
import { readFile, writeFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'

const training = ['clair-de-lune', 'fur-elise', 'maple-leaf-rag', 'prelude-in-e-minor', 'waltz-in-b-minor']
const holdout = 'the-entertainer'
async function examples(piece) {
  const { notes } = JSON.parse(
    await readFile(new URL('../private/scores/' + piece + '.json', import.meta.url)),
  )
  const rows = []
  for (const staff of [1, 2]) {
    // The outer voice carries a chord's rhythm. Don't weight big chords more.
    const attacks = new Map()
    for (const [at, pitch, ticks, , hand] of notes) {
      if (hand !== staff) continue
      const previous = attacks.get(at)
      if (!previous || (staff === 1 ? pitch > previous.pitch : pitch < previous.pitch))
        attacks.set(at, { at, pitch, ticks })
    }
    const line = [...attacks.values()].sort((a, b) => a.at - b.at)
    for (const [i, { at, ticks }] of line.entries()) {
      if (!line[i + 1]) continue
      const gap = line[i + 1].at - at
      if (gap % 2 || at % 2 || ticks % 2 || ticks < 2 || ticks > gap || gap > 8) continue
      rows.push({ offset: (at / 2) % 4, gap: gap / 2, length: ticks / 2 })
    }
  }
  return rows
}

assert(!training.includes(holdout))
const counts = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => [0, 0, 0, 0]))
const rows = (await Promise.all(training.map(examples))).flat()
for (const { offset, gap, length } of rows) counts[offset][gap - 1][length - 1]++
await writeFile(new URL('../lib/rhythm-counts.json', import.meta.url), JSON.stringify(counts) + '\n')
console.log('Training attacks:', rows.length)

// Simulate shortened releases only. This is a test of the notation prior,
// not a measurement of pitch recognition, musicality or real-world accuracy.
const { writtenLength } = await import('../lib/rhythm.ts')
const held = await examples(holdout)
for (const gate of [1, 0.75, 0.5]) {
  let before = 0,
    after = 0
  for (const { offset, gap, length } of held) {
    const measured = length * gate
    if (Math.max(1, Math.round(measured)) === length) before++
    if (writtenLength(offset / 4, gap / 4, measured / 4) * 4 === length) after++
  }
  console.log({ holdout, gate, examples: held.length, before, after })
}
