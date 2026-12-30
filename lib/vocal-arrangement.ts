import { mixChords } from './mix-harmony'
import { bassPath } from './bass-phrasing'
import { type Performance, strongestLead } from './performance'
import { phrasePreference } from './voice-leading'

type Event = Performance['notes'][number]
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]

// Section boundaries can omit beats or shift the tracker by half a beat.
// Use the typical local tempo as a search range, then require independent
// evidence for the same pulse in each quarter of the accompaniment.
function backingPulse(beats: number[], harmony: Event[]) {
  const typical = median(beats.slice(1).map((t, i) => t - beats[i]))
  if (typical < 0.38 || typical > 0.95) return
  const starts = harmony.map((n) => n.start).sort((a, b) => a - b)
  const span = starts.at(-1)! - starts[0]
  if (span < 12) return
  const frequency = 2 / typical
  const step = 0.2 / span
  let best = 0,
    tick = 0,
    origin = 0
  for (let f = frequency * 0.95; f <= frequency * 1.05; f += step) {
    let x = 0,
      y = 0
    for (const start of starts) {
      const phase = 2 * Math.PI * start * f
      x += Math.cos(phase)
      y += Math.sin(phase)
    }
    const weight = Math.hypot(x, y)
    if (weight > best) {
      best = weight
      tick = 1 / f
      origin = (Math.atan2(y, x) * tick) / (2 * Math.PI)
    }
  }
  if (best < 0.55 * starts.length) return
  // Refit on the inliers so rounding the search frequency can't accumulate
  // into a sixteenth-note shift near the ends of long recordings.
  const points = starts
    .map((start) => ({ start, i: Math.round((start - origin) / tick) }))
    .filter(({ start, i }) => Math.abs(start - origin - i * tick) < tick * 0.2)
  if (points.length < 0.7 * starts.length) return
  const avg = points.reduce((sum, p) => sum + p.i, 0) / points.length
  const variance = points.reduce((sum, p) => sum + (p.i - avg) ** 2, 0)
  if (!variance) return
  tick = points.reduce((sum, p) => sum + (p.i - avg) * p.start, 0) / variance
  origin = points.reduce((sum, p) => sum + p.start - p.i * tick, 0) / points.length
  for (let section = 0; section < 4; section++) {
    const part = starts.slice(
      Math.floor((section * starts.length) / 4),
      Math.floor(((section + 1) * starts.length) / 4),
    )
    const steady = part.filter((t) => {
      const slot = (t - origin) / tick
      return Math.abs(slot - Math.round(slot)) <= 0.17
    })
    if (steady.length < part.length * 0.65) return
  }
  return { tick, origin }
}

function group(events: Event[], origin: number, unit: number) {
  const slots = new Map<number, Event[]>()
  for (const n of events) {
    const i = Math.round((n.start - origin) / unit)
    if (!slots.has(i)) slots.set(i, [])
    slots.get(i)!.push(n)
  }
  return slots
}

// Rank detected bass notes in short phrases. Never continue a pattern
// across a rest or synthesize a note just to complete a chord.
function bassPhrases(groups: Map<number, Event[]>) {
  const out = new Map<number, Event>()
  const steps = [...groups.keys()].sort((a, b) => a - b)
  for (let i = 0; i < steps.length;) {
    const first = i++
    while (i < steps.length && i - first < 8 && steps[i] - steps[i - 1] <= 2) i++
    const slots = steps.slice(first, i)
    const choices = slots.map((slot) => {
      const options = groups.get(slot)!
      const weight = (n: Event) =>
        n.confidence + Math.min(0.25, n.duration) + (n.source === 'bass' ? 0.35 : 0)
      options.sort((a, b) => weight(b) - weight(a))
      return [
        ...new Set(options.filter((n) => weight(n) >= weight(options[0]) - 0.18).map((n) => n.pitch)),
      ].slice(0, 3)
    })
    const path = bassPath(choices)
    slots.forEach((slot, index) => {
      const options = groups.get(slot)!
      out.set(slot, options.find((n) => n.pitch === path?.[index]) ?? options[0])
    })
  }
  return out
}

// An octave displacement is allowed for piano range and brief detector
// errors. Keep each pitch class and restart at genuine phrase boundaries.
function pianoRegister(lead: Map<number, Event>, shift: number) {
  const slots = [...lead.keys()].sort((a, b) => a - b)
  type Path = { pitch: number; cost: number; previous?: Path }
  for (let i = 0; i < slots.length;) {
    const first = i
    let paths: Path[] = []
    do {
      const note = lead.get(slots[i])!
      const original = note.pitch + shift
      paths = [original, original - 12, original + 12]
        .filter((p) => p >= 48 && p <= 88)
        .map((pitch) => {
          let previous: Path | undefined,
            best = Infinity
          for (const path of paths) {
            const leap = Math.abs(path.pitch - pitch)
            const cost = path.cost + Math.max(0, leap - 7) ** 2
            if (cost < best) {
              best = cost
              previous = path
            }
          }
          const change = pitch === original ? 0 : 12 * note.confidence
          return { pitch, cost: (previous ? best : 0) + change, previous }
        })
      i++
    } while (i < slots.length && slots[i] - slots[i - 1] <= 6)
    let best: Path | undefined = paths.sort((a, b) => a.cost - b.cost)[0]
    for (let j = i - 1; j >= first && best; j--, best = best.previous) lead.get(slots[j])!.pitch = best.pitch
  }
}

// A separated singing line can carry sixteenths over a straight eighth-note
// accompaniment. Don't force it through the instrumental spectral picker.
export function arrangeVocals(
  p: Performance,
  seconds: number,
  spectrum: (times: number[], tick: number) => Float64Array[],
): Performance | undefined {
  if (p.beats.length < 24) return
  const harmony = p.notes.filter((n) => n.source === 'harmony' && n.confidence >= 0.45)
  const vocals = p.notes.filter(
    (n) => n.source === 'lead' && n.confidence >= 0.55 && (n.duration >= 0.08 || n.confidence >= 0.8),
  )
  if (harmony.length < p.beats.length || vocals.length < p.beats.length * 0.6) return
  const pulse = backingPulse(p.beats, harmony)
  if (!pulse) return
  const { tick, origin } = pulse
  const unit = tick / 2
  const lower = p.notes
    .filter(
      (n) =>
        (n.source === 'bass' && n.confidence >= 0.55) ||
        (n.source === 'harmony' &&
          n.pitch >= 33 &&
          n.pitch < 55 &&
          n.duration >= tick * 0.35 &&
          (n.confidence >= 0.55 || (n.confidence >= 0.45 && n.duration >= tick))),
    )
    .map((n) => (n.pitch < 33 ? { ...n, pitch: n.pitch + 12 } : n))
  if (lower.length < p.beats.length * 0.4) return
  const times = Array.from({ length: Math.ceil((seconds - origin) / tick) }, (_, i) =>
    Math.max(0, origin + i * tick),
  )
  const frames = spectrum(times, tick)
  if (!frames.some((f) => f.some((x) => x > 0))) return
  // Reject a brief slide into a longer pitch. Keep short, distinct
  // attacks and don't force pitches into a presumed key.
  vocals.sort((a, b) => a.start - b.start)
  const settled = new Set(
    vocals.filter((n) => n.duration >= unit && n.confidence >= 0.7).map((n) => n.pitch % 12),
  )
  const upper = group(
    vocals.filter((note, i) => {
      const next = vocals[i + 1]
      const prior = vocals[i - 1]
      if (note.duration < 0.09 && settled.size >= 4 && !settled.has(note.pitch % 12)) {
        const sliding = (other: Event | undefined) =>
          other && Math.abs(other.pitch - note.pitch) === 1 && settled.has(other.pitch % 12)
        if (
          (sliding(prior) && note.start - prior.start - prior.duration < 0.08) ||
          (sliding(next) && next.start - note.start - note.duration < 0.08)
        )
          return false
      }
      return (
        !next ||
        note.duration >= 0.09 ||
        next.duration < note.duration * 1.5 ||
        next.start - note.start - note.duration > 0.025 ||
        Math.abs(note.pitch - next.pitch) !== 1
      )
    }),
    origin,
    unit,
  )
  const anchors = new Map<number, number>()
  for (const [i, notes] of upper)
    if (notes.length === 1 && notes[0].confidence >= 0.7) anchors.set(i, notes[0].pitch)
  const shift = median(vocals.map((n) => n.pitch)) < 60 ? 12 : 0
  const lead = new Map<number, Event>()
  let previous: Event | undefined
  for (const i of [...upper.keys()].sort((a, b) => a - b)) {
    const choices = upper.get(i)!
    const preference =
      choices.length === 2 ? phrasePreference('lead', choices[0].pitch, choices[1].pitch, i, anchors) : 0
    const prior = previous && choices[0].start - previous.start < 0.9 ? previous.pitch : undefined
    const note = strongestLead(choices, prior, preference)!
    previous = note
    lead.set(i, { ...note })
  }
  // A weak tail after a strong sustained vowel is often its room echo.
  let held: Event | undefined
  for (const [i, n] of lead) {
    if (
      held &&
      held.pitch === n.pitch &&
      n.velocity < held.velocity * 0.65 &&
      n.start - held.start - held.duration < 0.1 &&
      n.duration < tick &&
      held.duration > tick
    ) {
      held.duration = n.start + n.duration - held.start
      lead.delete(i)
    } else held = n
  }
  pianoRegister(lead, shift)
  // Preserve instrumental answers outside vocal phrases. A backing attack
  // between syllables must never substitute for another sung note.
  const backing = group(harmony, origin, tick)
  for (const [slot, notes] of backing) {
    const i = slot * 2
    if ([-4, -3, -2, -1, 0, 1, 2, 3, 4].some((d) => upper.has(i + d))) continue
    const answer = notes
      .filter((n) => n.pitch >= 55 && n.pitch <= 88 && n.confidence >= 0.7 && n.duration >= tick * 0.7)
      .sort((a, b) => b.confidence - a.confidence)[0]
    if (answer) lead.set(i, answer)
  }
  // During gaps in the low stem a longer, lower chord tone can carry
  // the left hand. Require another voice above it and spectral support.
  const options = group(lower, origin, tick)
  // Recover a missed bass onset only when a new fundamental attacks
  // and rings through to a matching detection on the following beat.
  for (const [i, group] of [...options]) {
    const n = group.find((n) => n.pitch >= 36 && n.pitch < 55 && n.confidence >= 0.7)
    if (!n) continue
    for (let j = i - 3; j < i; j++) {
      if (
        j < 1 ||
        options.has(j) ||
        (frames[j]?.[n.pitch] ?? 0) < 0.09 ||
        frames[j][n.pitch] - frames[j - 1][n.pitch] < 0.07 ||
        !frames.slice(j, i).every((frame) => frame[n.pitch] > 0.05)
      )
        continue
      options.set(j, [{ ...n, start: origin + j * tick, duration: (i - j) * tick, confidence: 0.6 }])
      break
    }
  }
  for (const [slot, notes] of backing) {
    if (options.has(slot)) continue
    const top = lead.get(slot * 2) ?? lead.get(slot * 2 - 1) ?? lead.get(slot * 2 + 1)
    if (!top) continue
    const middle = notes.filter(
      (n) =>
        n.pitch >= 55 &&
        n.pitch <= 62 &&
        n.pitch <= top.pitch - 4 &&
        n.confidence >= 0.55 &&
        n.duration >= tick * 0.7 &&
        frames[slot]?.[n.pitch] > 0.055,
    )
    if (middle.length) options.set(slot, middle)
  }
  const bass = bassPhrases(options)
  if (bass.size < p.beats.length * 0.4) return
  // Don't re-strike a clipped backing tone on every eighth. Rejoin it
  // only if the fundamental stays audible with no fresh attack.
  for (const [slot, n] of bass) {
    const prior = bass.get(slot - 1)
    if (!prior || prior.pitch !== n.pitch || n.source !== 'harmony' || prior.duration < 0.5 * tick) continue
    const power = frames[slot]?.[n.pitch] ?? 0
    if (power < 0.045 || power > (frames[slot - 1]?.[n.pitch] ?? 0) * 1.25) continue
    bass.set(slot - 1, { ...prior, duration: tick + Math.min(tick, n.duration) })
    bass.delete(slot)
  }
  const notes: Event[] = []
  function write(line: Map<number, Event>, source: 'bass' | 'lead', stride: number) {
    const keys = [...line.keys()].sort((a, b) => a - b)
    for (const [index, i] of keys.entries()) {
      const n = line.get(i)!
      const start = Math.max(0, origin + i * stride)
      const next = keys[index + 1] === undefined ? seconds : origin + keys[index + 1] * stride
      let measured = Math.max(unit, Math.round(n.duration / unit) * unit)
      // Avoid a sixteenth rest before a still-ringing tone's next attack.
      const interval = next - start
      const following = line.get(keys[index + 1])
      if (
        source === 'lead' &&
        following &&
        following.start - n.start - n.duration <= 0.06 &&
        interval - measured <= unit + 0.001
      )
        measured = interval
      if (
        source === 'bass' &&
        interval > measured &&
        interval - measured <= unit + 0.001 &&
        (frames[i + Math.floor((measured + 0.001) / tick)]?.[n.pitch] ?? 0) > 0.06
      )
        measured = interval
      const duration = Math.min(measured, interval, seconds - start)
      if (duration <= 0) continue
      notes.push({
        ...n,
        source,
        start,
        duration,
        velocity: source === 'bass' ? Math.sqrt(n.velocity) * 0.75 : n.velocity * 0.85,
      })
    }
  }
  write(lead, 'lead', unit)
  write(bass, 'bass', tick)
  notes.sort((a, b) => a.start - b.start)
  // Don't silently lose an intro, an instrumental bridge or the ending.
  let cursor = 0
  for (const n of [...p.notes].sort((a, b) => a.start - b.start)) {
    if (n.confidence < 0.65 || n.duration < tick * 0.5 || (n.source === 'harmony' && n.pitch > 88)) continue
    while (cursor < notes.length && notes[cursor].start < n.start - 2 * tick) cursor++
    if (!notes[cursor] || notes[cursor].start > n.start + 2 * tick) return
  }
  const beats: number[] = []
  for (let t = origin; t < seconds; t += tick * 2) if (t >= 0) beats.push(t)
  const start = Math.round((notes[0].start - origin) / unit) / 2
  const firstBass = Math.min(...bass.keys())
  const pickup = (firstBass - start) / 2
  // Only assume a short lead-in if recurring bass changes support the
  // first bass attack as the downbeat.
  const changes = [...bass]
    .filter(([, n]) => n.pitch < 55)
    .filter(([, n], j, all) => j === 0 || all[j - 1][1].pitch % 12 !== n.pitch % 12)
  const aligned = changes.filter(([i]) => (i - firstBass) % 8 === 0)
  const hasPickup = pickup > 0 && pickup <= 2 && aligned.length >= 4 && aligned.length >= changes.length * 0.4
  const first = hasPickup ? firstBass : Math.max(0, Math.round(start))
  const slots = group(
    notes.filter((n) => n.source !== 'bass' || n.pitch < 55),
    origin,
    tick,
  )
  const chords = mixChords(frames.slice(first), slots, first)
  return { ...p, notes, beats, chords, ...(hasPickup ? { pickupBeats: pickup } : {}) }
}
