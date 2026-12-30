// Independent transfer check. Use the actual worker lookup on a straight
// eighth grid, with correct surrounding attacks and equal detection support.
import { readFileSync } from 'node:fs'
import { phrasePreference, phraseScore } from '../lib/voice-leading.ts'

const works = ['clair-de-lune', 'fur-elise', 'maple-leaf-rag', 'prelude-in-e-minor', 'the-entertainer', 'waltz-in-b-minor']
const totals = new Map()
const win = (margin) => margin > 0 ? 1 : margin < 0 ? 0 : 0.5

for (const name of works) {
  const { notes } = JSON.parse(readFileSync(new URL(`../private/scores/${name}.json`, import.meta.url)))
  const slots = new Map()
  for (const [time, pitch, , , staff] of notes) {
    // Skip off-grid attacks instead of treating fast runs as chords.
    if (time % 4) continue
    const slot = time / 4
    if (!slots.has(slot)) slots.set(slot, [new Set(), new Set()])
    slots.get(slot)[staff - 1].add(pitch)
  }
  for (const hand of ['lead', 'bass']) {
    const anchors = new Map()
    for (const [slot, [upper, lower]] of slots) {
      const line = hand === 'lead' ? upper : lower
      if (line.size) anchors.set(slot, hand === 'lead' ? Math.max(...line) : Math.min(...line))
    }
    const positions = [...anchors.keys()].sort((a, b) => a - b)
    for (const [i, slot] of positions.entries()) {
      const before = positions[i - 1]
      const after = positions[i + 1]
      if (!(slot - before <= 4 && after - slot <= 4)) continue
      const pitch = anchors.get(slot)
      const distance = (p) => Math.abs(p - anchors.get(before)) + Math.abs(p - anchors.get(after))
      const left = positions[i - 2]
      const right = positions[i + 2]
      const context = [
        before - left <= 4 ? anchors.get(left) : undefined,
        anchors.get(before), anchors.get(after),
        right - after <= 4 ? anchors.get(right) : undefined,
      ]
      const tasks = [['octave', [pitch - 12, pitch + 12].filter((p) => p >= 21 && p <= 108)]]
      if (hand === 'lead') {
        const [upper, lower] = slots.get(slot)
        const others = [...new Set([...upper, ...lower])].filter((p) => p !== pitch && Math.abs(p - pitch) <= 12)
        if (others.length) tasks.push(['piano', others])
      }
      for (const [task, alternatives] of tasks) {
        const key = hand + ' ' + task
        const row = totals.get(key) ?? { count: 0, nearest: 0, trees: 0, learned: 0 }
        row.count++
        for (const other of alternatives) {
          row.nearest += win(distance(other) - distance(pitch)) / alternatives.length
          row.trees += win(phraseScore(hand, pitch, context) - phraseScore(hand, other, context)) / alternatives.length
          row.learned += win(phrasePreference(hand, pitch, other, slot, anchors)) / alternatives.length
        }
        totals.set(key, row)
      }
    }
  }
}
for (const [task, { count, nearest, trees, learned }] of totals) {
  const rate = (wins) => (100 * wins / count).toFixed(2) + '%'
  console.log(task, count, 'two neighbors', rate(nearest), 'trees', rate(trees), 'worker preference', rate(learned))
}
