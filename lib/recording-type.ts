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
  // A faint, short octave above the same sustained voice is often a
  // partial. Require a held fundamental and a clear return to it on
  // the next attack. Preserve detached, accented and independent notes.
  return result.filter((note, i) => {
    if (note.duration > 0.25 || note.velocity >= 0.45 || note.pitch < 72) return true
    const lower = note.pitch - 12
    const supported = (n: Score['notes'][number]) => n.pitch === lower && n.velocity > note.velocity * 1.5
    const before = result
      .slice(Math.max(0, i - 8), i)
      .some((n) => supported(n) && n.start < note.start && n.start + n.duration >= note.start + note.duration)
    if (!before) return true
    return !result.slice(i + 1, i + 9).some((n) => supported(n) && n.start === note.start + note.duration)
  })
}
