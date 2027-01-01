import type { Evidence } from '../lib/cover-timing'

// For a piano part with the staff labels removed, learn when its lowest
// attack belongs to the lower staff. A candidate is always a detected key.
type Group = { tick: number; keys: number[] }
type Tree = number | [number, number, Tree, Tree]

export function staffFeatures(groups: Group[], index: number) {
  const { tick, keys } = groups[index]
  const low = keys[0]
  const width = keys.at(-1)! - low
  const context = (step: number) => {
    let bottom = 109,
      top = 0,
      count = 0
    for (let i = index + step; groups[i] && Math.abs(groups[i].tick - tick) <= 8; i += step) {
      const pitches = groups[i].keys
      bottom = Math.min(bottom, pitches[0])
      top = Math.max(top, pitches.at(-1)!)
      count++
    }
    const neighbor = groups[index + step]
    return [
      count,
      count ? bottom - low : 36,
      count ? top - low : -36,
      count ? neighbor.keys[0] - low : 36,
      count ? Math.abs(neighbor.tick - tick) : 9,
    ]
  }
  return [low, keys.length, width, keys.length > 1 ? keys[1] - low : 0, ...context(-1), ...context(1)]
}

export function lowerProbability(trees: Tree[], row: number[]) {
  let score = 0
  for (let node of trees) {
    while (typeof node !== 'number') node = row[node[0]] <= node[1] ? node[2] : node[3]
    score += node
  }
  return 1 / (1 + Math.exp(-score))
}

type Input = { notes: Evidence[]; bass: Evidence[]; candidates: Evidence[] }
type Mode = 'existing' | 'low' | 'learned' | 'strict'

// Experimental alternatives share the same snapped timeline. Never reassign
// a detected bass part or generate a pitch that wasn't heard in the backing.
export function selectLower(grid: Input, trees: Tree[], mode: Mode): Evidence[] {
  const existing = grid.bass
  if (mode === 'existing' || existing.some((n) => n.source === 'bass')) return existing
  const strict = mode === 'strict'
  const result = strict ? [] : [...existing]
  const grouped = new Map<number, Evidence[]>()
  for (const n of grid.notes) {
    if (n.source !== 'harmony' || n.confidence < 0.55) continue
    const group = grouped.get(n.start) ?? []
    if (!group.some((a) => n.pitch === a.pitch)) group.push(n)
    grouped.set(n.start, group)
  }
  const groups = [...grouped].map(([start, events]) => {
    events.sort((a, b) => a.pitch - b.pitch)
    return { tick: start * 4, events, keys: events.map((n) => n.pitch) }
  })
  const lead = grid.notes.filter((n) => n.source === 'lead' && n.confidence >= 0.55)
  if (strict) lead.push(...grid.candidates.filter((n) => n.confidence >= 0.65))
  const support = grid.notes.filter(
    (n) => (n.source === 'lead' || n.source === 'harmony') && n.confidence >= 0.7,
  )
  for (const [i, { events }] of groups.entries()) {
    const n = events[0]
    if (n.pitch > 60 || n.confidence < (strict ? 0.82 : 0.7)) continue
    if (!strict && existing.some((a) => a.start === n.start)) continue
    if (
      lead.some(
        (a) =>
          Math.abs(n.pitch - a.pitch) < 3 && a.start < n.start + n.duration && a.start + a.duration > n.start,
      )
    )
      continue
    if (
      strict &&
      (n.pitch < 28 || !support.some((a) => Math.abs(a.start - n.start) <= 1 && a.pitch >= n.pitch + 5))
    )
      continue
    if (
      mode === 'low'
        ? n.pitch > 54
        : lowerProbability(trees, staffFeatures(groups, i)) < (strict ? 0.95 : 0.8)
    )
      continue
    result.push(n)
  }
  return result.sort((a, b) => a.start - b.start)
}
