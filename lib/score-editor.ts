import type { Score } from './score'
import { arrangeScore } from './arrangement'

export type Note = Score['notes'][number]
export const tick = 1 / 8
export const noteOrder = (a: Note, b: Note) => a.start - b.start || a.pitch - b.pitch

export function pitchLabel(pitch: number, flats = false) {
  const names = flats
    ? ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B']
    : ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
  return names[pitch % 12] + (Math.floor(pitch / 12) - 1)
}

// Freeze this edition into its own draft. Reapplying a difficulty filter
// after every change could silently drop a correction or move it to another hand.
export function editorCopy(source: Score): Score {
  const score = arrangeScore(source)
  return { ...score, level: undefined, style: undefined, notes: [...score.notes].sort(noteOrder) }
}

export type Snapshot = { notes: Note[]; selected: number }
export function revise(score: Score, selected: number, change: Partial<Note> | null): Snapshot {
  const notes = score.notes.slice()
  const [prior] = notes.splice(selected, 1)
  if (!prior) throw new Error('Choose a note first.')
  if (change === null) {
    if (!notes.length) throw new Error('Keep at least one note in the score.')
    return { notes, selected: Math.min(selected, notes.length - 1) }
  }
  const note = { ...prior, ...change }
  if (!Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127)
    throw new Error('This pitch is outside the supported range.')
  if (note.start < 0 || note.duration < tick || ((note.start + note.duration) * 60) / score.bpm > 310)
    throw new Error('Keep this note within the score limits.')
  const start = Math.round(note.start / tick)
  const end = start + Math.max(1, Math.round(note.duration / tick))
  if (
    (change.pitch !== undefined || change.duration !== undefined || change.start !== undefined) &&
    notes.some((other) => {
      if (other.pitch !== note.pitch) return false
      const onset = Math.round(other.start / tick)
      return onset < end && onset + Math.max(1, Math.round(other.duration / tick)) > start
    })
  )
    throw new Error('Another note of the same pitch overlaps here.')
  notes.push(note)
  notes.sort(noteOrder)
  return { notes, selected: notes.indexOf(note) }
}
