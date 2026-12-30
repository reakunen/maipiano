import { z } from 'zod'
import type { Score } from './score'
import type { Performance } from './performance'
import { sampleRate } from './notation'

export const corrections = z.strictObject({ edits: z.array(z.array(z.int()).length(2)).max(48) })
export function passage(p: Performance, pcm: ArrayBuffer) {
  // Stable indices refer to the unquantized detector events. One second
  // of context on either side is audible but cannot be edited.
  const candidates = p.notes.map((n, id) => ({ n, id })).filter(({ n }) => n.confidence < 0.65)
  if (!candidates.length) return
  const weakest = candidates.reduce((a, b) => (a.n.confidence < b.n.confidence ? a : b))
  // Dense passages may exceed the request budget. Shrink around the
  // same uncertain onset, leaving context and original event IDs intact.
  for (const width of [10, 5, 2, 1]) {
    const start =
      width === 10
        ? Math.floor(weakest.n.start / 10) * 10
        : Math.max(0, Math.floor(weakest.n.start) - Math.floor(width / 2))
    const from = Math.max(0, start - 1)
    const end = start + width
    const eligible = new Set(candidates.filter(({ n }) => n.start >= start && n.start < end).map((e) => e.id))
    const rows = p.notes.flatMap((n, id) =>
      n.start >= from && n.start < end + 1
        ? [
            [
              id,
              Math.round((n.start - from) * 1000),
              Math.round(n.duration * 1000),
              n.pitch,
              eligible.has(id) ? 1 : 0,
            ],
          ]
        : [],
    )
    if (rows.length <= 180 && JSON.stringify(rows).length <= 2048)
      return { clip: pcm.slice(from * sampleRate * 2, (end + 1) * sampleRate * 2), rows, eligible }
  }
}
export function applyCorrections(p: Performance, eligible: Set<number>, raw: unknown) {
  const notes = p.notes.slice()
  const seen = new Set<number>()
  for (const [id, pitch] of corrections.parse(raw).edits) {
    const n = p.notes[id]
    if (
      !n ||
      !eligible.has(id) ||
      seen.has(id) ||
      pitch < 21 ||
      pitch > 108 ||
      Math.abs(pitch - n.pitch) > 12
    )
      throw new Error('Invalid correction')
    seen.add(id)
    if (pitch === n.pitch) continue
    if (
      notes.some((m) => m.pitch === pitch && m.start < n.start + n.duration && m.start + m.duration > n.start)
    )
      throw new Error('Overlapping correction')
    notes[id] = { ...n, pitch }
  }
  return { ...p, notes }
}

// Re-quantization and melody selection must not propagate an edit to adjacent
// notes or turn a reachable chord into an unplayable one.
export function safeRevision(original: Score, candidate: Score) {
  if (
    original.bpm !== candidate.bpm ||
    original.beats !== candidate.beats ||
    original.notes.length !== candidate.notes.length
  )
    return false
  let held: Score['notes'] = []
  for (const [i, n] of candidate.notes.entries()) {
    const prior = original.notes[i]
    if (n.start !== prior.start || n.duration !== prior.duration || n.staff !== prior.staff) return false
    held = held.filter((m) => m.start + m.duration > n.start)
    const hand = (m: Score['notes'][number]) => m.staff ?? (m.pitch >= 60 ? 1 : 2)
    if (hand(n) !== hand(prior)) return false
    const same = held.filter((m) => hand(m) === hand(n))
    if (same.length >= 5 || same.some((m) => Math.abs(m.pitch - n.pitch) > 12)) return false
    held.push(n)
  }
  return true
}
