import type { Performance } from './performance'
import { phrasePreference } from './voice-leading'

type Event = Performance['notes'][number]
export type Evidence = Event

const endAt = (n: Evidence) => n.start + n.duration
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]

// Reconstruct an occasional missed pulse at a section boundary. Retain local
// tempo changes. Mark long extrapolations as unsuitable for new accompaniment.
export function coverGrid(p: Performance) {
  if (p.beats.length < 5) return
  const period = median(p.beats.slice(1).map((t, i) => t - p.beats[i]))
  if (period < 0.3 || period > 1.2) return
  const times = [p.beats[0]]
  const uncertain = new Set<number>()
  for (const t of p.beats.slice(1)) {
    const last = times.at(-1)!
    const distance = (t - last) / period
    if (distance < 0.5) continue
    const count = distance > 1.55 ? Math.round(distance) : 1
    for (let j = 1; j <= count; j++) {
      if (count > 2 || distance < 0.64 || Math.abs(distance - count) > 0.4) uncertain.add(times.length - 1)
      times.push(last + ((t - last) * j) / count)
    }
  }
  if (times.length < 5) return
  const position = (t: number) => {
    let a = 0,
      b = times.length - 1
    while (b - a > 1) {
      const mid = (a + b) >> 1
      if (times[mid] <= t) a = mid
      else b = mid
    }
    return a + (t - times[a]) / (times[b] - times[a])
  }
  const snap = (t: number) => Math.round(position(t) * 4) / 4
  const events = (notes: Event[]): Evidence[] =>
    notes
      .map((n) => {
        const beat = position(n.start)
        const start =
          n.source === 'bass' && Math.abs(beat - Math.round(beat)) < 0.17 ? Math.round(beat) : snap(n.start)
        return { ...n, start, duration: Math.max(0.25, snap(n.start + n.duration) - start) }
      })
      .sort((a, b) => a.start - b.start || b.confidence - a.confidence)

  const notes = events(p.notes)
  const bass = notes.filter((n) => n.source === 'bass' && n.confidence >= 0.5)
  // A guitar or piano can carry the bass without a dedicated bass stem.
  // Require a real low attack and a separate voice sounding above it.
  const backing = notes.filter((n) => n.source === 'harmony' && n.confidence >= 0.55 && n.duration >= 0.5)
  const highest = new Map<number, number>()
  for (const n of backing) highest.set(n.start, Math.max(n.pitch, highest.get(n.start) ?? 0))
  const lower = new Map<number, Evidence>()
  for (const n of backing) {
    if (n.pitch < 33 || n.pitch > 54 || highest.get(n.start)! - n.pitch < 5 || n.confidence < 0.65) continue
    if (bass.some((b) => b.start < endAt(n) + 0.25 && endAt(b) > n.start - 0.25)) continue
    if ((lower.get(n.start)?.pitch ?? 109) > n.pitch) lower.set(n.start, n)
  }
  if (lower.size) {
    bass.push(...lower.values())
    bass.sort((a, b) => a.start - b.start)
  }
  const changes = bass.filter((n, i) => !i || n.pitch % 12 !== bass[i - 1].pitch % 12)
  const down = (p.downbeats ?? []).map((t) => Math.round(position(t)))
  const triples = down.filter((t, i) => i && t - down[i - 1] === 3)
  const meter = triples.length >= 3 && triples.length >= down.length * 0.65 ? 3 : 4
  const votes = new Array<number>(meter).fill(0)
  for (const t of down) votes[((t % meter) + meter) % meter] += 2
  for (const n of changes) {
    const slot = Math.round(n.start)
    if (Math.abs(slot - n.start) <= 0.25) votes[((slot % meter) + meter) % meter]++
  }
  const peak = Math.max(...votes)
  const certain = peak >= 3 && peak > 0.55 * votes.reduce((a, b) => a + b, 0)
  const phase = certain ? votes.indexOf(peak) : 0
  const bpm = Math.round((60 * (times.length - 1)) / (times.at(-1)! - times[0]))
  const reliable = (from: number, end: number) => {
    if (from < -1 || end > times.length + 1) return false
    for (let i = Math.floor(from); i < end; i++) if (uncertain.has(i)) return false
    return true
  }
  return { notes, bass, meter, phase, certain, bpm, reliable, times, candidates: events(p.candidates ?? []) }
}

type Grid = NonNullable<ReturnType<typeof coverGrid>>

// A strong separated singer wins, even on an expressive leap. When no singer
// is present, accept only a stable, prominent pitch from the remaining stems.
export function coverMelody(grid: Grid) {
  const singers = grid.notes.filter(
    (n) => n.source === 'lead' && n.confidence >= 0.55 && (n.duration >= 0.5 || n.confidence >= 0.72),
  )
  const groups = new Map<number, Evidence[]>()
  function add(n: Evidence) {
    const group = groups.get(n.start) ?? []
    group.push(n)
    groups.set(n.start, group)
  }
  for (const n of singers) add(n)
  let cursor = 0
  for (const n of grid.candidates) {
    if (n.confidence < 0.72 || n.pitch < 48 || n.pitch > 88) continue
    while (cursor < singers.length && singers[cursor].start + singers[cursor].duration <= n.start - 1)
      cursor++
    const next = singers[cursor]
    if (next && next.start < n.start + n.duration + 1) continue
    add(n)
  }
  const anchors = new Map<number, number>()
  for (const [t, group] of groups)
    if (group.length === 1 && group[0].confidence >= 0.75) anchors.set(t * 4, group[0].pitch)
  const melody: Evidence[] = []
  for (const [start, group] of [...groups].sort(([a], [b]) => a - b)) {
    const [a, b] = group
    const preference = b ? phrasePreference('lead', a.pitch, b.pitch, start * 4, anchors) : 0
    const best = b && b.confidence - a.confidence > preference * 0.12 ? b : a
    const previous = melody.at(-1)
    if (previous) previous.duration = Math.min(previous.duration, start - previous.start)
    melody.push({ ...best })
  }
  // Correct only short, uncertain octave slips surrounded by matching anchors.
  // Choose one octave for each phrase, keeping the source pitches untouched.
  const registered: Evidence[] = []
  for (let i = 0; i < melody.length;) {
    const first = i++
    while (i < melody.length && melody[i].start - melody[i - 1].start - melody[i - 1].duration < 1.5) i++
    const phrase = melody.slice(first, i)
    const shift = median(phrase.map((n) => n.pitch)) < 57 ? 12 : 0
    for (const [j, n] of phrase.entries()) {
      const prev = phrase[j - 1],
        next = phrase[j + 1]
      const slip =
        prev &&
        next &&
        prev.pitch === next.pitch &&
        Math.abs(n.pitch - prev.pitch) === 12 &&
        n.confidence < 0.7 &&
        n.duration <= 0.5 &&
        prev.confidence >= 0.8 &&
        next.confidence >= 0.8
      let pitch = (slip ? prev.pitch : n.pitch) + shift
      if (pitch > 91) pitch -= 12
      registered.push({ ...n, pitch })
    }
  }
  return { registered, singers: singers.length }
}

// Ignore single-bar fluctuations. Change tempo only after two coherent
// measures on either side of a downbeat confirm a persistent shift.
export function tempoSections({ times, meter, bpm, certain }: Grid, origin: number, limit: number) {
  if (!certain || !Number.isInteger(origin)) return { bpm, tempos: undefined }
  const boundaries: number[] = []
  for (let beat = origin; beat < times.length && beat <= limit + 0.25; beat += meter)
    if (beat >= 0) boundaries.push(beat)
  const lengths = boundaries.slice(1).map((beat, i) => times[beat] - times[boundaries[i]])
  const changes = [0]
  const alike = (a: number, b: number) => Math.abs(a - b) <= 0.045 * b
  for (let i = 2; i + 1 < lengths.length; i++) {
    if (i - changes.at(-1)! < 2) continue
    if (
      alike(lengths[i - 1], lengths[i - 2]) &&
      alike(lengths[i], lengths[i + 1]) &&
      Math.abs(lengths[i] - lengths[i - 1]) > 0.08 * lengths[i - 1]
    )
      changes.push(i)
  }
  if (changes.length === 1) return { bpm, tempos: undefined }
  const segments = changes.map((index, i) => {
    const a = boundaries[index],
      b = boundaries[changes[i + 1] ?? lengths.length]
    return { start: a - origin, bpm: Math.round((600 * (b - a)) / (times[b] - times[a])) / 10 }
  })
  return { bpm: segments[0].bpm, tempos: segments.slice(1) }
}
