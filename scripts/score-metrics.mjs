import { musicXML } from '../lib/musicxml.ts'

// Ordered one-to-one matches per key, with 50 ms onset tolerance.
export function compare(reference, detected, pitch = (n) => n.pitch) {
  if (!reference.length && !detected.length) return null
  const keys = new Map()
  for (const note of [...detected].sort((a, b) => a.start - b.start)) {
    const key = pitch(note)
    if (!keys.has(key)) keys.set(key, [])
    keys.get(key).push(note)
  }
  let hits = 0,
    offsets = 0
  for (const n of reference.slice().sort((a, b) => a.start - b.start)) {
    const q = keys.get(pitch(n))
    while (q?.length && q[0].start < n.start - 0.05) q.shift()
    if (q?.length && q[0].start <= n.start + 0.05) {
      const hit = q.shift()
      hits++
      if (Math.abs(hit.start + hit.duration - n.start - n.duration) <= Math.max(0.05, n.duration * 0.2))
        offsets++
    }
  }
  return {
    hits,
    missed: reference.length - hits,
    extra: detected.length - hits,
    precision: hits / (detected.length || 1),
    recall: hits / (reference.length || 1),
    onsetF1: (2 * hits) / (reference.length + detected.length),
    offsetF1: (2 * offsets) / (reference.length + detected.length),
  }
}

// Keep a single attack for each hand at each score time, ignoring inner chord tones.
function outer(notes, staff) {
  const attacks = new Map()
  for (const n of notes) {
    if (n.staff !== staff) continue
    const old = attacks.get(n.start)
    if (!old || (staff === 1 ? n.pitch > old.pitch : n.pitch < old.pitch)) attacks.set(n.start, n)
  }
  return [...attacks.values()]
}

export function scoreMetrics(reference, score, scoreOffsetSeconds = 0) {
  const annotated = reference.every((n) => n.staff)
  const staves = new Map()
  if (annotated && score?.notes.some((n) => !n.staff)) {
    // Advanced scores may leave hand assignment to the engraver. Read its
    // indexed initial attacks and ignore tied continuations.
    for (const [, index, staff] of musicXML(score, true).matchAll(
      /<note id="mp-(\d+)">.*?<staff>([12])<\/staff>/g,
    ))
      staves.set(Number(index), Number(staff))
  }
  const notes =
    score?.notes.map((n, i) => ({
      pitch: n.pitch,
      staff: n.staff ?? staves.get(i),
      start: scoreOffsetSeconds + (n.start * 60) / score.bpm,
      duration: (n.duration * 60) / score.bpm,
    })) ?? []
  const overall = compare(reference, notes)
  if (!annotated) return overall
  const treble = outer(reference, 1)
  const lead = outer(notes, 1)
  return {
    ...overall,
    melody: compare(treble, lead),
    melodyPitchClass: compare(treble, lead, (n) => n.pitch % 12),
    bass: compare(outer(reference, 2), outer(notes, 2)),
  }
}
