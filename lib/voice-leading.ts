import model from './voice-model.json'

type Voice = 'lead' | 'bass'
type Tree = number | [number, number, Tree, Tree]
type Context = [number | undefined, number, number, number | undefined]

// Keep these integer features aligned with scripts/train-voices.py. The two
// inner anchors are required. A missing outer anchor has distance 36.
export function phraseScore(hand: Voice, pitch: number, [left, a, b, right]: Context) {
  const x = pitch - a
  const y = b - pitch
  const row = [
    Math.abs(x), Math.abs(y), Math.min(Math.abs(x), Math.abs(y)), Math.max(Math.abs(x), Math.abs(y)),
    Math.abs(x - y), Math.abs(b - a), x, y,
    left === undefined ? 36 : Math.abs(pitch - left),
    right === undefined ? 36 : Math.abs(pitch - right),
    left === undefined ? 36 : Math.abs(x - (a - left)),
    right === undefined ? 36 : Math.abs(y - (right - b)),
  ]
  let score = 0
  for (let node of model[hand] as Tree[]) {
    while (typeof node !== 'number') node = row[node[0]] <= node[1] ? node[2] : node[3]
    score += node
  }
  return score
}

// Return a bounded preference for the first of two heard alternatives.
// Never move a note or let this estimate become another slot's anchor.
export function phrasePreference(
  hand: Voice,
  first: number,
  second: number,
  slot: number,
  anchors: Map<number, number>,
) {
  const gap = Math.abs(first - second)
  if (!gap || gap > 12 || (hand === 'bass' && gap !== 12)) return 0
  function near(from: number, direction: number) {
    for (let i = 1; i <= 4; i++) {
      const index = from + i * direction
      const pitch = anchors.get(index)
      if (pitch !== undefined) return { index, pitch }
    }
  }
  const a = near(slot, -1)
  const b = near(slot, 1)
  if (!a || !b) return 0
  // For a vocal octave, the shorter route between two known neighbors
  // transferred more reliably than the trees. Abstain on ties.
  if (hand === 'lead' && gap === 12) {
    const distance = (pitch: number) => Math.abs(pitch - a.pitch) + Math.abs(pitch - b.pitch)
    const advantage = distance(second) - distance(first)
    return advantage / 24
  }
  const context: Context = [near(a.index, -1)?.pitch, a.pitch, b.pitch, near(b.index, 1)?.pitch]
  const margin = phraseScore(hand, first, context) - phraseScore(hand, second, context)
  return Math.tanh(margin / 2)
}
