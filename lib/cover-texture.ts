import model from './cover-model.json'
import type { Evidence } from './cover-timing'

export type Texture = 'space' | 'anchor' | 'pulse' | 'broken' | 'chord'
type Tree = number | [number, number, Tree, Tree]
export const coverVersion = model.version
export type Cell = {
  start: number
  length: number
  lead: Evidence[]
  harmony: Evidence[]
  bass: Evidence[]
}

// Same class order, zero initial logits and integer splits as train-cover.py.
export function textureProbabilities(row: number[]) {
  const likelihood = (model.trees as Tree[][]).map((forest) => {
    let score = 0
    for (let node of forest) {
      while (typeof node !== 'number') node = row[node[0]] <= node[1] ? node[2] : node[3]
      score += node
    }
    return Math.exp(score)
  })
  const total = likelihood.reduce((a, b) => a + b)
  return Object.fromEntries(model.labels.map((name, i) => [name, likelihood[i] / total])) as Record<
    Texture,
    number
  >
}

function lowAttacks(cell?: Cell) {
  return new Set(cell?.bass.filter((n) => n.pitch <= 54).map((n) => n.start))
}

export function textureFeatures(cell: Cell, before?: Cell, after?: Cell) {
  const { start, lead, harmony, bass } = cell
  const upper = harmony.map((n) => n.pitch)
  const low = bass.filter((n) => n.pitch <= 54).map((n) => n.pitch)
  const voice = lead.map((n) => n.pitch)
  const widths = new Map<number, Set<number>>()
  for (const n of harmony) {
    const group = widths.get(n.start) ?? new Set<number>()
    group.add(n.pitch)
    widths.set(n.start, group)
  }
  const spread = (p: number[]) => (p.length ? Math.min(12, Math.max(...p) - Math.min(...p)) : 0)
  const offbeat = (n: number) => (n - start) % 1 >= 0.25 && (n - start) % 1 <= 0.75
  const hits = (c?: Cell) => new Set(c?.harmony.map((n) => n.start)).size
  return [
    Math.min(6, lead.length),
    Math.min(6, widths.size),
    Math.min(6, new Set(upper.map((p) => p % 12)).size),
    Math.min(4, Math.max(0, ...[...widths.values()].map((group) => group.size))),
    Number(harmony.some((n) => n.start - start < 0.25)),
    Number(harmony.some((n) => offbeat(n.start))),
    spread(voice),
    Math.min(6, hits(before)),
    Math.min(6, hits(after)),
    Math.min(6, after?.lead.length ?? 0),
    Math.min(3, new Set(low).size),
    spread(low),
    low.length && upper.length ? Math.min(24, Math.min(...upper) - Math.min(...low)) : 24,
    low.length ? Math.min(24, Math.min(...low) - 28) : 24,
    Math.min(4, lowAttacks(cell).size),
    Number([...lowAttacks(cell)].some(offbeat)),
    Math.min(4, lowAttacks(before).size),
    Math.min(4, lowAttacks(after).size),
  ]
}

export function transitionScore(from: Texture, to: Texture) {
  const row = model.transitions[model.labels.indexOf(from)]
  return Math.log(row[model.labels.indexOf(to)] / row.reduce((a, b) => a + b))
}
