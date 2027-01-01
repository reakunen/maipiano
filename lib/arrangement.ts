import { scoreSeconds } from './tempo'
import { handSplit, type Score } from './score'

type Note = Score['notes'][number]
type Staff = 1 | 2

// Work on copies, including any tails that we shorten. A later change of
// difficulty must always start with the original attacks and releases.
function reduceScore(source: Score): Score {
  const score = source.composer === 'Personal upload' ? { ...source, composer: '' } : source
  if (!score.level || score.level === 'Advanced') return score

  const beginner = score.level === 'Beginner'
  const sorted = [...score.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const notes: Note[] = []
  const held: Record<Staff, Note[]> = { 1: [], 2: [] }
  const previous: Record<Staff, Note | undefined> = { 1: undefined, 2: undefined }
  const bar = (score.beats * 4) / (score.denominator ?? 4)
  const pulse = score.denominator === 8 && score.beats % 3 === 0 ? 1.5 : 1
  const hasTreble = sorted.some((n) => (n.staff ? n.staff === 1 : n.pitch >= 60))
  const ends = (n: Note) => n.start + n.duration

  function play(staff: Staff, chord: Note[]) {
    // The upper line leads the right hand and the bass leads the left.
    if (staff === 1) chord.reverse()
    const lead = chord[0]
    if (!lead) return
    const last = previous[staff]
    const time = lead.start
    if (beginner && last) {
      const seconds = scoreSeconds(score, time) - scoreSeconds(score, last.start)
      // Keep downbeats, thin rapid runs, and avoid rapid octave jumps.
      if (
        time % bar !== 0 &&
        (seconds < 0.18 || (Math.abs(lead.pitch - last.pitch) > 10 && seconds < 0.35))
      )
        return
      if (staff === 2 && hasTreble && Math.floor(time / pulse) === Math.floor(last.start / pulse)) return
    }

    const selected = [lead]
    if (!beginner) {
      // At most three keys within one octave. Prefer the nearest inner
      // pitches to avoid large shifts when moving between adjacent shapes.
      for (const other of chord.slice(1)) {
        if (selected.length === 3 || Math.abs(lead.pitch - other.pitch) > 12) break
        if (Math.abs(other.pitch - selected[selected.length - 1].pitch) >= 3) selected.push(other)
      }
    }
    const low = Math.min(...selected.map((n) => n.pitch))
    const high = Math.max(...selected.map((n) => n.pitch))
    let keys = selected.length
    held[staff] = held[staff].filter((n) => {
      if (ends(n) <= time) return false
      // Preserve independent long holds where the hand can still reach.
      // Clip short pedal overlaps at the next attack, never fill a gap.
      if (
        !beginner &&
        n.pitch >= high - 12 &&
        n.pitch <= low + 12 &&
        ends(n) - time >= 0.5 &&
        keys < 3 &&
        !selected.some((s) => s.pitch === n.pitch)
      ) {
        keys++
        return true
      }
      n.duration = time - n.start
      return false
    })
    const opposite = staff === 1 ? 2 : 1
    held[opposite] = held[opposite].filter((n) => {
      if (ends(n) <= time) return false
      if (n.start === time || (staff === 1 ? n.pitch < low : n.pitch > high)) return true
      n.duration = time - n.start
      return false
    })
    for (const n of selected) {
      const copy = { ...n, staff }
      notes.push(copy)
      held[staff].push(copy)
    }
    previous[staff] = lead
  }

  for (let i = 0; i < sorted.length;) {
    let j = i + 1
    while (j < sorted.length && sorted[j].start === sorted[i].start) j++
    const group = sorted.slice(i, j)
    // Honour documented staff assignments. For unassigned chords, share
    // wide intervals between hands even if both notes lie above middle C.
    const low = group[0].pitch
    const high = group[group.length - 1].pitch
    const split = handSplit(low, high)
    const upper: Note[] = []
    const lower: Note[] = []
    for (const n of group) {
      const staff = n.staff ?? (n.pitch >= split ? 1 : 2)
      if (staff === 1) upper.push(n)
      else lower.push(n)
    }
    if (upper.length && lower.length && upper[0].pitch < lower[lower.length - 1].pitch) {
      // A notated hand crossing needn't force a stretch in an easier edition.
      // Keep the same division of work but give higher keys to the right.
      play(1, group.slice(lower.length))
      play(2, group.slice(0, lower.length))
    } else {
      play(1, upper)
      play(2, lower)
    }
    i = j
  }
  return { ...score, notes: notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch) }
}

// Honor articulation on previously saved scores after hand reduction. Only shorten held notes,
// keeping all detected pitches, rests, attacks and the original score intact.
export function arrangeScore(source: Score): Score {
  const score = reduceScore(source)
  const style = score.style
  if (!style || style === 'Original') return score
  const treble = (n: Note) => (n.staff ? n.staff === 1 : n.pitch >= 60)
  const melody = new Map<number, number>()
  const chords = new Set<number>()
  for (const n of score.notes) {
    if (!treble(n)) continue
    if (melody.has(n.start)) chords.add(n.start)
    melody.set(n.start, Math.max(melody.get(n.start) ?? 0, n.pitch))
  }
  const pulse = score.denominator === 8 && score.beats % 3 === 0 ? 1.5 : 1
  const bar = (score.beats * 4) / (score.denominator ?? 4)
  const notes = score.notes.map((note) => {
    const upper = treble(note)
    const lead = upper && melody.get(note.start) === note.pitch
    let duration = note.duration
    let gain: number
    const phase = (note.start / pulse) % 1
    const offbeat = phase >= 0.375 && phase <= 0.625
    const beat = (note.start % bar) / pulse
    const chord = upper && chords.has(note.start)
    switch (style) {
      case 'Classical piano':
        gain = lead ? 1.12 : 0.8
        if (upper && !lead && duration >= 1) duration -= 0.125
        break
      case 'Bossa nova':
        gain = upper ? (offbeat ? 1.18 : 0.85) : phase === 0 ? 1.05 : 0.82
        if (chord || (upper && offbeat)) duration = Math.min(duration, 0.5 * pulse)
        if (!upper) duration = Math.min(duration, 0.75 * pulse)
        break
      case 'Pop ballad':
        gain = lead ? 1.16 : upper ? 0.72 : phase === 0 ? 0.94 : 0.74
        if (!upper && duration >= pulse) duration -= 0.125
        break
      case 'Jazz piano':
        gain = upper ? (offbeat ? 1.22 : lead ? 1 : 0.86) : 0.78
        if (chord) duration = Math.min(duration, offbeat ? 0.25 : 0.5)
        if (!upper) duration = Math.min(duration, pulse)
        break
      case 'Blues':
        gain = upper ? (beat % 2 === 1 ? 1.24 : 0.94) : 1.07
        if (chord && beat % 2 === 1) duration = Math.min(duration, 0.5 * pulse)
        if (upper && !lead) duration = Math.min(duration, pulse)
        break
      case 'Ragtime':
        gain = upper ? (offbeat ? 1.2 : 0.95) : phase === 0 ? 1.12 : 0.8
        if (!upper || chord) duration = Math.min(duration, 0.25 * pulse)
        break
      case 'Cinematic':
        gain = upper ? (lead ? (duration >= pulse ? 1.15 : 0.9) : 0.68) : beat === 0 ? 1.25 : 0.88
        if (upper && !lead && duration > pulse) duration -= 0.25
        break
      case 'Minimalist':
        return {
          ...note,
          duration: Math.min(duration, 0.5 * pulse),
          velocity: note.velocity > 0 ? 0.32 + 0.36 * note.velocity : 0,
        }
      default: {
        // A new style needs an explicit treatment. Leave unknown legacy data unchanged.
        style satisfies never
        return note
      }
    }
    return { ...note, duration, velocity: Math.min(1, note.velocity * gain) }
  })
  return { ...score, notes }
}
