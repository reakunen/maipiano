import { scoreSeconds } from '../lib/tempo.ts'
import { musicXML } from '../lib/musicxml.ts'

// Ordered one-to-one matches per key, with 50 ms onset tolerance.
export function compare(reference, detected, pitch = (n) => n.pitch, matched) {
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
      matched?.(n, hit)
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

// Count sound inside substantial reference rests. Ignore brief articulation
// gaps and leave a 50 ms tolerance at each edge. Union overlapping chord tones.
function restIntrusion(reference, output, staff) {
  const sorted = (notes) => notes.filter((n) => n.staff === staff).sort((a, b) => a.start - b.start)
  const events = sorted(output)
  let end = -Infinity,
    cursor = 0,
    gaps = 0,
    seconds = 0,
    filled = 0
  for (const n of sorted(reference)) {
    if (Number.isFinite(end) && n.start - end >= 0.3) {
      gaps++
      const stop = n.start - 0.05
      let from = end + 0.05
      seconds += stop - from
      while (cursor < events.length && events[cursor].start + events[cursor].duration <= from) cursor++
      for (let i = cursor; i < events.length && events[i].start < stop; i++) {
        const e = events[i]
        const to = Math.min(stop, e.start + e.duration)
        filled += Math.max(0, to - Math.max(from, e.start))
        from = Math.max(from, to)
      }
    }
    end = Math.max(end, n.start + n.duration)
  }
  return { gaps, seconds, filled }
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
      start: scoreOffsetSeconds + scoreSeconds(score, n.start),
      duration: scoreSeconds(score, n.start + n.duration) - scoreSeconds(score, n.start),
    })) ?? []
  const overall = compare(reference, notes)
  if (!annotated) return overall
  const treble = outer(reference, 1)
  const lead = outer(notes, 1)
  const matched = new Set()
  let releaseError = 0
  const melody = compare(treble, lead, undefined, (a, b) => {
    matched.add(a)
    matched.add(b)
    releaseError += Math.abs(a.start + a.duration - b.start - b.duration)
  })
  const remaining = (events) => events.filter((n) => !matched.has(n))
  const octaveErrors = compare(remaining(treble), remaining(lead), (n) => n.pitch % 12)?.hits ?? 0
  return {
    ...overall,
    melody,
    octaveErrors,
    meanMelodyReleaseError: melody?.hits ? releaseError / melody.hits : null,
    melodyRests: restIntrusion(reference, notes, 1),
    bassRests: restIntrusion(reference, notes, 2),
    melodyPitchClass: compare(treble, lead, (n) => n.pitch % 12),
    bass: compare(outer(reference, 2), outer(notes, 2)),
  }
}

export function invalidMeasures(xml) {
  const bars = [...xml.matchAll(/<measure [^>]*>([\s\S]*?)<\/measure>/g)]
  if (!bars.length) throw Error('Empty MusicXML')
  return bars.filter(([, bar]) => {
    const ticks = Number(bar.match(/<backup><duration>(\d+)/)?.[1])
    return [1, 2].some(
      (staff) =>
        [...bar.matchAll(/<note[^>]*>([\s\S]*?)<\/note>/g)]
          .filter(([, n]) => n.includes('<staff>' + staff + '</staff>') && !n.includes('<chord/>'))
          .reduce((t, [, n]) => t + Number(n.match(/<duration>(\d+)/)?.[1]), 0) !== ticks,
    )
  }).length
}

export function handConflicts(notes) {
  let held = [],
    errors = 0
  for (const n of notes) {
    held = held.filter((a) => a.start + a.duration > n.start)
    if (
      held.some((a) =>
        a.staff === n.staff
          ? Math.abs(a.pitch - n.pitch) > 12 || a.pitch === n.pitch
          : n.staff === 1
            ? a.pitch >= n.pitch
            : n.pitch >= a.pitch,
      )
    )
      errors++
    held.push(n)
  }
  return errors
}
