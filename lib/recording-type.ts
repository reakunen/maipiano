import type { Score } from './score'

// Basic Pitch reports pitches across the whole mix. For crowded attacks,
// preserve the outer voices and the two strongest remaining chord tones.
// Work on quantized note groups so the tempo and timing stay unchanged.
export function pianoReduction(notes: Score['notes']) {
  const result: Score['notes'] = []
  for (let start = 0; start < notes.length;) {
    let end = start + 1
    while (end < notes.length && notes[end].start === notes[start].start) end++
    const group = notes.slice(start, end)
    if (group.length <= 4) result.push(...group)
    else {
      group.sort((a, b) => a.pitch - b.pitch)
      const inner = group.slice(1, -1).sort((a, b) => b.velocity - a.velocity)
      result.push(group[0], ...inner.slice(0, 2).sort((a, b) => a.pitch - b.pitch), group[group.length - 1])
    }
    start = end
  }
  return result
}
