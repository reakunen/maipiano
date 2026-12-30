import { handSplit, type LevelChoice, type PlayingLevel, type Score } from './score'

// A recovery job may have no browser notes. Carry the preference separately
// until a detector has produced a score that we can evaluate.
export function levelSettings(choice: LevelChoice) {
  return choice === 'Adaptive' ? { adaptive: true as const } : { level: choice }
}

type Attack = { low: number; high: number; keys: number }

export function estimateLevel({ notes, bpm }: Pick<Score, 'notes' | 'bpm'>): PlayingLevel {
  const hands = [new Map<number, Attack>(), new Map<number, Attack>()]
  const ranges = new Map<number, { low: number; high: number }>()
  for (const { start, pitch } of notes) {
    const range = ranges.get(start)
    if (range) {
      range.low = Math.min(range.low, pitch)
      range.high = Math.max(range.high, pitch)
    } else ranges.set(start, { low: pitch, high: pitch })
  }
  for (const { start, pitch, staff } of notes) {
    const { low, high } = ranges.get(start)!
    const hand = hands[staff ? staff - 1 : pitch < handSplit(low, high) ? 1 : 0]
    const attack = hand.get(start)
    if (attack) {
      attack.low = Math.min(attack.low, pitch)
      attack.high = Math.max(attack.high, pitch)
      attack.keys++
    } else hand.set(start, { low: pitch, high: pitch, keys: 1 })
  }

  // Judge each hand independently. Alternating hands and chord tones
  // don't count as rapid runs. Ignore isolated noisy detections.
  let level: PlayingLevel = 'Beginner'
  for (const hand of hands) {
    const attacks = [...hand].sort(([a], [b]) => a - b)
    let moderate = 0
    let hard = 0
    for (const [i, [start, attack]] of attacks.entries()) {
      const prior = attacks[i - 1]
      const seconds = prior ? ((start - prior[0]) * 60) / bpm : Infinity
      const span = attack.high - attack.low
      const shift = prior ? Math.max(attack.low - prior[1].high, prior[1].low - attack.high) : 0
      if (seconds < 0.18 || (shift > 9 && seconds < 0.36) || span > 12 || attack.keys > 3) hard++
      if (seconds < 0.36 || (shift > 7 && seconds < 0.6) || attack.keys > 1) moderate++
    }
    if (hard >= Math.max(4, attacks.length * 0.25)) return 'Advanced'
    if (moderate >= Math.max(2, attacks.length * 0.15)) level = 'Intermediate'
  }
  return level
}

// A specialist or GPT result can differ from the browser fallback.
export function resolveLevel(score: Score): Score {
  return score.adaptive ? { ...score, level: estimateLevel(score) } : score
}
