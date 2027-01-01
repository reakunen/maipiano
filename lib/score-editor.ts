import { scoreSeconds } from './tempo'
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
  return { ...score, level: undefined, adaptive: undefined, style: undefined, notes: [...score.notes].sort(noteOrder) }
}

export type Snapshot = { notes: Note[]; selected: number }
type Draft = Snapshot & { title: string }
type History = { past: Draft[]; current: Draft; future: Draft[]; pendingTitle?: string }
type Action =
  | { type: 'title'; value: string }
  | { type: 'select'; index: number }
  | { type: 'edit'; revision: Snapshot }
  | { type: 'finishTitle' | 'undo' | 'redo' }

export function startHistory({ notes, title }: Score): History {
  return { past: [], current: { notes, selected: 0, title }, future: [] }
}

// Notes are immutable. Keep up to 80 revisions, sharing unchanged note objects.
function record({ past, current }: History, next: Draft): History {
  return { past: [...past.slice(-79), current], current: next, future: [] }
}

export function editorHistory(state: History, action: Action): History {
  // The browser owns text undo while typing. Commit one title change on blur,
  // preserving redo when the user restores the previous title before leaving.
  if (action.type === 'title')
    return { ...state, pendingTitle: action.value === state.current.title ? undefined : action.value }
  if (state.pendingTitle !== undefined) state = record(state, { ...state.current, title: state.pendingTitle })

  const { current, past, future } = state
  switch (action.type) {
    case 'finishTitle':
      return state
    case 'select':
      return { ...state, current: { ...current, selected: action.index } }
    case 'edit':
      return record(state, { ...current, ...action.revision })
    case 'undo':
      if (!past.length) return state
      return { past: past.slice(0, -1), current: past[past.length - 1], future: [...future, current] }
    case 'redo':
      if (!future.length) return state
      return { past: [...past, current], current: future[future.length - 1], future: future.slice(0, -1) }
  }
}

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
  if (note.start < 0 || note.duration < tick || scoreSeconds(score, note.start + note.duration) > 310)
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
