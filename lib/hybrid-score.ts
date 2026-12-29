import { z } from 'zod'
import { meters, sampleRate } from './notation'
import type { Score } from './score'

// Match the MusicXML writer's grid. Integers avoid drift and compact rows
// leave more of the output budget available for longer piano recordings.
export const transcription = z.strictObject({
  meter: z.enum(meters),
  fifths: z.int().min(-7).max(7),
  bpm: z.int().min(25).max(350),
  pickup: z.boolean(),
  notes: z.array(z.array(z.int()).length(5)).min(1).max(24000),
})

export function transcriptionLimits(bytes: number) {
  const seconds = Math.ceil(bytes / (2 * sampleRate))
  return { seconds, hints: 12 * seconds, maxOutput: 2048 + seconds * 160 }
}

export function detectorHints(score: Score, bytes: number) {
  const { hints } = transcriptionLimits(bytes)
  const count = Math.min(score.notes.length, hints)
  // Thin dense estimates uniformly so the end of the clip has context too.
  return Array.from({ length: count }, (_, i) => {
    const note = score.notes[Math.floor((i * score.notes.length) / count)]
    return [Math.round(note.start * 8), Math.round(note.duration * 8), note.pitch]
  })
}

export function hybridScore(source: Score, raw: unknown, bytes: number): Score {
  const result = transcription.parse(raw)
  const { bpm, fifths, pickup } = result
  const [beats, denominator] = result.meter.split('/').map(Number)
  const seconds = bytes / (2 * sampleRate)
  const bar = (beats * 4) / denominator
  const notes = result.notes
    .map(([tick, length, pitch, velocity, staff]) => {
      if (
        tick < 0 ||
        length < 1 ||
        pitch < 21 ||
        pitch > 108 ||
        velocity < 1 ||
        velocity > 127 ||
        (staff !== 1 && staff !== 2)
      )
        throw new Error('Invalid piano event')
      return { start: tick / 8, duration: length / 8, pitch, velocity: velocity / 127, staff: staff as 1 | 2 }
    })
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const padding = pickup ? notes[0].start : 0
  if (pickup && (!padding || padding >= bar)) throw new Error('Invalid pickup')
  const held = new Map<number, number>()
  let lastAttack = 0
  for (const note of notes) {
    const end = note.start + note.duration
    if ((end * 60) / bpm > 310 || ((end - padding) * 60) / bpm > seconds + 0.5)
      throw new Error('Note outside selection')
    for (const [key, release] of held) if (release <= note.start) held.delete(key)
    if (held.has(note.pitch) || held.size >= 10) throw new Error('Invalid overlapping notes')
    held.set(note.pitch, end)
    lastAttack = ((note.start - padding) * 60) / bpm
  }
  // Don't publish a plausible-looking fragment in place of a full recording.
  // Compare coverage, never require the detector's pitches or exact rhythm.
  const localEnd = source.notes.reduce((end, n) => Math.max(end, n.start), 0)
  const localSpan = source.notes.length ? ((localEnd - source.notes[0].start) * 60) / source.bpm : seconds
  if (lastAttack + Math.max(1, 0.15 * localSpan) < localSpan) throw new Error('Incomplete transcription')
  return { ...source, bpm, beats, denominator: denominator === 8 ? 8 : 4, fifths, pickup, notes }
}
