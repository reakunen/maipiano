import type { Score } from './score'
import type { SampleSettings } from './transcribe'

function beatMap(beats: number[]) {
  if (beats.length < 5) return
  const intervals = beats.slice(1).map((t, i) => t - beats[i])
  const mean = (beats.at(-1)! - beats[0]) / intervals.length
  if (mean < 0.3 || mean > 1.25 || intervals.some((n) => n < 0.65 * mean || n > 1.4 * mean)) return
  return {
    bpm: Math.round(60 / mean),
    position(seconds: number) {
      let i = 0
      while (i < intervals.length - 1 && beats[i + 1] < seconds) i++
      return Math.round(4 * (i + (seconds - beats[i]) / intervals[i])) / 4
    },
  }
}

// Favor common time unless several bars have a clear triple accent.
export function inferMeter(notes: Score['notes']) {
  const pulses = new Map<number, number>()
  for (const n of notes) {
    if (!Number.isInteger(n.start)) continue
    const strength = n.velocity + Math.min(1, n.duration) * 0.15 + (n.pitch < 54 ? 0.12 : 0)
    pulses.set(n.start, Math.max(strength, pulses.get(n.start) ?? 0))
  }
  if (pulses.size < 10) return 4
  function contrast(period: number) {
    let down = 0,
      other = 0,
      count = 0
    for (const [beat, accent] of pulses) {
      if (beat % period === 0) {
        down += accent
        count++
      } else other += accent
    }
    return count >= 4 && count < pulses.size ? down / count - other / (pulses.size - count) : 0
  }
  return contrast(3) > Math.max(0.18, contrast(4) + 0.12) ? 3 : 4
}

type Notes = Score['notes']

// Score candidate tempos against nearby attack intervals. Local comparisons
// tolerate rubato better than forcing the last note to align with the first.
function tempo(attacks: number[]) {
  if (attacks.length < 3 || attacks[attacks.length - 1] - attacks[0] < 1.5) return 100
  const intervals: number[] = []
  for (let i = 0; i < attacks.length; i++) {
    for (let j = i + 1; j < attacks.length && j <= i + 12; j++) {
      const interval = attacks[j] - attacks[i]
      if (interval > 6) break
      intervals.push(interval)
    }
  }
  if (!intervals.length) return 100
  let best = 100
  let bestFit = -Infinity
  for (let bpm = 55; bpm <= 170; bpm++) {
    let fit = 0
    for (const interval of intervals) {
      const position = (interval * bpm) / 60
      const eighths = Math.round(position * 2)
      const error = position - eighths / 2
      fit += (eighths % 2 ? 0.66 : 1) * Math.exp(-80 * error * error)
    }
    fit *= 1 - 0.00003 * (bpm - 100) ** 2
    if (fit > bestFit) {
      bestFit = fit
      best = bpm
    }
  }
  return best
}

// Choose a key signature that minimizes written accidentals. Relative major
// and minor keys share the same signature, so this does not assume a mode.
export function keySignature(notes: Notes) {
  if (notes.length < 8) return 0
  const counts = new Array<number>(12).fill(0)
  for (const note of notes) counts[note.pitch % 12]++
  const diatonic = [0, 2, 4, 5, 7, 9, 11]
  let best = 0
  let bestFit = -Infinity
  for (let fifths = -5; fifths <= 6; fifths++) {
    const tonic = (60 + 7 * fifths) % 12
    const matches = diatonic.reduce((n, step) => n + counts[(tonic + step) % 12], 0)
    const fit = matches - Math.abs(fifths) * 0.01 * notes.length
    if (fit > bestFit) {
      bestFit = fit
      best = fifths
    }
  }
  return best
}

export function quantize(events: Notes, sample?: SampleSettings, beats: number[] = []) {
  const attacks: number[] = []
  events = events.map((event) => ({ ...event })).sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  for (const event of events) {
    // Keep notes struck within 45 ms together as one chord.
    if (!attacks.length || event.start - attacks[attacks.length - 1] > 0.045) attacks.push(event.start)
    event.start = attacks[attacks.length - 1]
  }
  const map = sample ? undefined : beatMap(beats)
  const bpm = sample?.bpm ?? map?.bpm ?? tempo(attacks)
  const snap = (seconds: number) => Math.round((seconds * bpm) / 15) / 4
  const notes: Notes = []
  const origin = map?.position(attacks[0]) ?? 0
  const last = new Map<number, Notes[number]>()
  for (const event of events) {
    const start = map
      ? map.position(event.start) - origin
      : snap(event.start - attacks[0]) + (sample?.pickupOffset ?? 0)
    const duration = Math.max(
      0.25,
      map ? map.position(event.start + event.duration) - origin - start : snap(event.duration),
    )
    const prior = last.get(event.pitch)
    if (prior && prior.start === start) {
      prior.duration = Math.max(prior.duration, duration)
      prior.velocity = Math.max(prior.velocity, event.velocity)
      continue
    }
    if (prior) prior.duration = Math.min(prior.duration, start - prior.start)
    const note = { ...event, start, duration }
    notes.push(note)
    last.set(event.pitch, note)
  }
  return { bpm, notes, fifths: keySignature(notes), ...(sample ? {} : { beats: inferMeter(notes) }) }
}
