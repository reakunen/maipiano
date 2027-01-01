import type { Performance } from './performance'

type Event = Performance['notes'][number]
const release = (n: Event) => n.start + n.duration

// Only collapse rapid, continuous excursions between adjacent semitones.
// Gaps, articulated repeats and slow turns end a run. Work before beat snapping.
export function stabilizeSinging(p: Performance): Performance {
  const singing = p.notes.filter((n) => n.source === 'lead').sort((a, b) => a.start - b.start)
  if (singing.length < 3) return p
  const voice: Event[] = []
  for (let i = 0; i < singing.length;) {
    const first = singing[i]
    let j = i + 1
    const second = singing[j]
    if (second && Math.abs(first.pitch - second.pitch) === 1) {
      while (j < singing.length) {
        const n = singing[j],
          prev = singing[j - 1]
        if (
          n.pitch === prev.pitch ||
          ![first.pitch, second.pitch].includes(n.pitch) ||
          n.start - release(prev) > 0.035 ||
          n.duration > 0.135 ||
          (j > i + 1 && prev.duration > 0.135)
        )
          break
        j++
      }
    }
    if (j - i >= 5) {
      const run = singing.slice(i, j)
      const balance = run.reduce(
        (a, n) => a + (n.pitch === first.pitch ? 1 : -1) * n.duration * n.confidence,
        0,
      )
      const pitch = balance >= 0 ? first.pitch : second.pitch
      const final = singing[j]
      if (
        final?.pitch === pitch &&
        run.at(-1)!.pitch !== pitch &&
        final.start - release(run.at(-1)!) <= 0.035
      )
        j++
      voice.push({ ...first, pitch, duration: release(singing[j - 1]) - first.start })
      i = j
      continue
    }
    const prev = voice.at(-1)
    if (
      prev &&
      second &&
      first.duration < 0.15 &&
      prev.duration >= 0.2 &&
      second.duration >= 0.2 &&
      first.start - release(prev) < 0.1 &&
      second.start - release(first) < 0.15 &&
      prev.pitch === second.pitch &&
      Math.abs(first.pitch - prev.pitch) === 12 &&
      first.confidence < 0.7 &&
      Math.min(prev.confidence, second.confidence) >= 0.8
    ) {
      voice.push({ ...first, pitch: prev.pitch })
    } else voice.push(first)
    i++
  }
  const accompaniment = p.notes.filter(
    (n) => n.source !== 'lead' && (n.source !== 'harmony' || n.duration >= 0.065),
  )
  if (
    voice.length === singing.length &&
    accompaniment.length + voice.length === p.notes.length &&
    voice.every((n, i) => n === singing[i])
  )
    return p
  return { ...p, notes: [...voice, ...accompaniment].sort((a, b) => a.start - b.start) }
}
