import model from './bass-model.json'

const { motion, release } = model

// The table counts two consecutive signed intervals in connected left-hand
// passages. Keep the best path ending in each pair, since an identical last
// note reached from a different direction can suggest a different next note.
export function bassPath(options: number[][]) {
  type Path = { notes: number[]; score: number }
  let paths: Path[] = [{ notes: [], score: 0 }]
  for (const pitches of options) {
    const next = new Map<number, Path>()
    for (const { notes, score } of paths) {
      const last = notes.at(-1)
      const previous = notes.at(-2)
      for (const [rank, pitch] of pitches.entries()) {
        if (last !== undefined && Math.abs(pitch - last) > 12) continue
        const count = previous === undefined ? 0 : motion[12 + last! - previous][12 + pitch - last!]
        // Preserve acoustic ordering for ties and sparse training examples.
        const value = score + Math.log1p(count) - 0.35 * rank
        const key = (last ?? 0) * 128 + pitch
        if (value > (next.get(key)?.score ?? -Infinity))
          next.set(key, { notes: [...notes, pitch], score: value })
      }
    }
    paths = [...next.values()]
  }
  return paths.sort((a, b) => b.score - a.score)[0]?.notes
}

// A gap equal to the prevailing pulse is often a clipped note. A longer
// gap is more likely to contain a rest. Never infer a hold from timing alone.
export function connectionProbability(line: { start: number }[], index: number) {
  const nearby = []
  for (let i = Math.max(0, index - 4); i <= Math.min(line.length - 2, index + 4); i++) {
    if (i !== index) nearby.push(line[i + 1].start - line[i].start)
  }
  if (nearby.length < 4 || !line[index + 1]) return 0
  nearby.sort((a, b) => a - b)
  const mid = Math.floor(nearby.length / 2)
  const typical = (nearby[mid] + nearby[Math.floor((nearby.length - 1) / 2)]) / 2
  const ratio = (line[index + 1].start - line[index].start) / typical
  const [short, held] = release[[1.25, 1.75, 2.25].filter((x) => ratio > x).length]
  return (held + 1) / (held + short + 2)
}
