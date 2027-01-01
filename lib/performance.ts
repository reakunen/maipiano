import { z } from 'zod'
import { quantize } from './quantize'
import { chordSymbols, scoreSchema } from './score-schema'
import type { Score } from './score'

const seconds = z.number().min(0).max(301)
const event = z.strictObject({
  source: z.enum(['piano', 'lead', 'bass', 'harmony']),
  pitch: z.int().min(21).max(108),
  velocity: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  start: seconds,
  duration: seconds.positive(),
})
const performance = z.strictObject({
  version: z.literal(1),
  chords: chordSymbols,
  notes: z.array(event).max(24000),
  candidates: z.array(event.extend({ source: z.literal('lead') })).max(8000).optional(),
  downbeats: z.array(seconds).max(1000).optional(),
  beats: z.array(seconds).max(2000),
  pedals: z.array(z.tuple([seconds, seconds])).max(4000),
})
type Event = z.infer<typeof event>
// Only the local arrangement pass can infer pickup timing, never a remote response.
export type Performance = z.infer<typeof performance> & { pickupBeats?: number }

// Keep the actual attacks in seconds separate from the beat-aligned score.
export function readPerformance(raw: unknown, length: number): Performance {
  const p = performance.parse(raw)
  if (
    [p.beats, p.downbeats ?? []].some((times) =>
      times.some((t, i) => t > length + 0.05 || (i > 0 && t <= times[i - 1])),
    ) ||
    [...p.notes, ...(p.candidates ?? [])].some((n) => n.start >= length || n.start + n.duration > length + 0.08) ||
    p.pedals.some(([a, b]) => a >= b || b > length + 0.1)
  )
    throw new Error('Invalid event timing')
  return p
}

// Confidence matters most when two estimates disagree. Use a small,
// bounded continuity preference so a clear leap can still win.
export function strongestLead(group: Event[], previous?: number, preference = 0) {
  let best: Event | undefined
  let strength = -Infinity
  for (const n of group) {
    if (n.source !== 'lead') continue
    const distance = previous === undefined ? 0 : Math.abs(n.pitch - previous)
    const continuity = preference
      ? (n === group[0] ? 0.06 : -0.06) * preference
      : -0.01 * Math.min(12, distance)
    const support = n.confidence + 0.1 * n.velocity + 0.2 * Math.min(n.duration, 0.5) + continuity
    if (support > strength) {
      strength = support
      best = n
    }
  }
  return best
}

// Prefer the lead line over brighter high accompaniment. Keep the bass in
// the left hand and preserve short instrumental answers between vocal phrases.
function arrange(events: Event[]) {
  const out: Score['notes'] = []
  const active = new Map<number, Score['notes'][number]>()
  let leadEnd = 0,
    melody = 69,
    leadVelocity = 1
  for (let i = 0; i < events.length;) {
    const start = events[i].start
    let j = i + 1
    while (j < events.length && events[j].start - start <= 0.045) j++
    const group = events.slice(i, j)
    for (const [pitch, n] of active) if (n.start + n.duration <= start) active.delete(pitch)
    const salience = (n: Event) => n.confidence + n.velocity - 0.025 * Math.abs(n.pitch - melody)
    const previous = leadEnd > 0 && start - leadEnd < 0.5 ? melody : undefined
    const lead =
      strongestLead(group, previous) ??
      (leadEnd <= start
        ? group
            .filter((n) => n.source === 'harmony' && n.pitch >= 55)
            .sort((a, b) => salience(b) - salience(a))[0]
        : undefined)
    if (lead) {
      melody = lead.pitch
      leadEnd = start + lead.duration
      leadVelocity = lead.velocity
    }
    const singing = leadEnd > start
    const beneath = (n: Event) => !singing || n.pitch < melody
    const bass =
      group.find((n) => n.source === 'bass' && beneath(n)) ??
      group.find((n) => n.source !== 'lead' && n.pitch < 55 && beneath(n))

    function take(n: Event, staff: 1 | 2, inner = false) {
      // Check both hands, including notes that started on earlier beats.
      // Optional harmony must yield to an existing voice. A new outer
      // attack can release a conflicting tail in either hand.
      for (const held of active.values()) {
        const gap = staff === 1 ? n.pitch - held.pitch : held.pitch - n.pitch
        const conflict = held.staff === staff ? Math.abs(gap) > 12 : gap < (inner ? 3 : 1)
        if (!conflict) continue
        if (inner || held.start === start) return
        held.duration = start - held.start
        active.delete(held.pitch)
      }
      const limit = inner ? 0.78 : staff === 2 ? 0.9 : 1
      const velocity = singing ? Math.min(n.velocity, leadVelocity * limit) : n.velocity
      const note = { start, duration: n.duration, pitch: n.pitch, velocity, staff }
      active.set(n.pitch, note)
      out.push(note)
    }
    if (lead) take(lead, 1)
    if (bass) take(bass, 2)
    for (const n of group.sort((a, b) => salience(b) - salience(a))) {
      if (
        n.source !== 'harmony' ||
        active.has(n.pitch) ||
        active.size >= 4 ||
        n.pitch >= melody ||
        n.confidence < 0.35
      )
        continue
      if (n.pitch >= melody - 12) take(n, 1, true)
      else if (bass && n.pitch > bass.pitch && n.pitch <= bass.pitch + 12) take(n, 2, true)
    }
    i = j
  }
  return out
}

export function scorePerformance(source: Score, performance: Performance, mix: boolean) {
  const sorted = [...performance.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const notes = mix
    ? arrange(sorted)
    : sorted.map(({ start, duration, pitch, velocity }) => ({ start, duration, pitch, velocity }))
  if (!notes.length) throw new Error('No reliable notes')
  const result = quantize(notes, undefined, performance.beats)
  // Harmony estimates are made on complete four-beat windows only.
  const chords = mix && result.beats === 4 ? performance.chords : undefined
  const pickup = !!(mix && result.beats === 4 && performance.pickupBeats)
  if (pickup) {
    for (const n of result.notes) n.start += 4 - performance.pickupBeats!
  }
  return scoreSchema.parse({ ...source, ...result, chords: pickup ? chords?.map(c => ({...c,bar:c.bar+1})) : chords, pickup, denominator: 4 })
}
