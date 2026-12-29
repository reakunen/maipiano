import { z } from 'zod'
import { quantize } from './quantize'
import { scoreSchema } from './score-schema'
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
  notes: z.array(event).max(24000),
  beats: z.array(seconds).max(2000),
  pedals: z.array(z.tuple([seconds, seconds])).max(4000),
})
type Event = z.infer<typeof event>
export type Performance = z.infer<typeof performance>

// Keep the actual attacks in seconds separate from the beat-aligned score.
export function readPerformance(raw: unknown, length: number): Performance {
  const p = performance.parse(raw)
  if (
    p.beats.some((t, i) => t > length + 0.05 || (i > 0 && t <= p.beats[i - 1])) ||
    p.notes.some((n) => n.start >= length || n.start + n.duration > length + 0.08) ||
    p.pedals.some(([a, b]) => a >= b || b > length + 0.1)
  )
    throw new Error('Invalid event timing')
  return p
}

// Prefer the lead line over brighter high accompaniment. Keep the bass in
// the left hand and preserve short instrumental answers between vocal phrases.
function arrange(events: Event[]) {
  const out: Score['notes'] = []
  const active = new Map<number, number>()
  let leadEnd = 0,
    melody = 69
  for (let i = 0; i < events.length;) {
    const start = events[i].start
    let j = i + 1
    while (j < events.length && events[j].start - start <= 0.045) j++
    const group = events.slice(i, j)
    for (const [pitch, end] of active) if (end <= start + 0.04) active.delete(pitch)
    const salience = (n: Event) => n.confidence + n.velocity - 0.025 * Math.abs(n.pitch - melody)
    const lead =
      group.find((n) => n.source === 'lead') ??
      (leadEnd <= start
        ? group
            .filter((n) => n.source === 'harmony' && n.pitch >= 55)
            .sort((a, b) => salience(b) - salience(a))[0]
        : undefined)
    const bass = group.find((n) => n.source === 'bass') ?? group.find((n) => n.pitch < 55)
    const selected = new Map<number, 1 | 2>()
    function take(n: Event, staff: 1 | 2) {
      if (selected.has(n.pitch)) return
      selected.set(n.pitch, staff)
      active.set(n.pitch, n.start + n.duration)
      out.push({ start, duration: n.duration, pitch: n.pitch, velocity: n.velocity, staff })
    }
    if (lead) {
      take(lead, 1)
      melody = lead.pitch
      leadEnd = lead.start + lead.duration
    }
    if (bass && bass !== lead) take(bass, 2)
    for (const n of group.sort((a, b) => salience(b) - salience(a))) {
      if (
        n.source !== 'harmony' ||
        active.has(n.pitch) ||
        active.size >= 4 ||
        n.pitch >= melody ||
        n.confidence < 0.35
      )
        continue
      if (n.pitch >= melody - 12) take(n, 1)
      else if (bass && n.pitch > bass.pitch && n.pitch <= bass.pitch + 12) take(n, 2)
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
  return scoreSchema.parse({ ...source, ...result, pickup: false, denominator: 4 })
}
