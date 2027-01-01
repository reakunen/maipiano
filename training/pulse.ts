import type { Performance } from '../lib/performance'

// Offline comparison for keyboard backing. A consistent subdivision can
// survive a beat tracker switching metrical levels between sections.
const turn = 2 * Math.PI
function periodicity(times: number[], period: number) {
  let x = 0,
    y = 0
  for (const time of times) {
    const angle = (turn * time) / period
    x += Math.cos(angle)
    y += Math.sin(angle)
  }
  return { strength: Math.hypot(x, y) / times.length, phase: (period * Math.atan2(y, x)) / turn }
}

export function regularPulse(p: Performance): Performance {
  const end = p.beats.at(-1)
  if (!end || p.beats.length < 12 || p.notes.some((n) => n.source === 'bass' && n.confidence >= 0.5)) return p
  const detected = (60 * (p.beats.length - 1)) / (end - p.beats[0])
  // Do not give chords more votes than individual piano notes.
  const times: number[] = []
  for (const n of [...p.notes].sort((a, b) => a.start - b.start)) {
    if (n.source !== 'harmony' || n.confidence < 0.7 || n.start - (times.at(-1) ?? -1) < 0.035) continue
    times.push(n.start)
  }
  if (times.length < 24 || times.at(-1)! - times[0] < 12) return p

  // Require a shared phase over the full excerpt. Prefer the closest pulse
  // to the audio beat tracker in case of a half/double-time ambiguity.
  let best = 0,
    bpm = 0,
    phase = 0
  for (let i = 55 * 20; i <= 185 * 20; i++) {
    const speed = i / 20
    const subdivision = 15 / speed
    const fit = periodicity(times, subdivision)
    if (fit.strength < 0.84) continue
    const value = fit.strength - 0.25 * Math.abs(Math.log(speed / detected))
    if (value > best) {
      best = value
      bpm = speed
      phase = fit.phase
    }
  }
  if (!bpm || Math.abs(detected / bpm - 1) < 0.01) return p
  const step = 60 / bpm
  // Reject false periodicity from one long, steady region in a performance
  // with changing tempo, and reject ambiguous triplet reinterpretations.
  for (let i = 0; i < 3; i++) {
    const region = times.filter((t) => Math.min(2, Math.floor((3 * t) / end)) === i)
    const matches = region.filter((t) => {
      const position = ((t - phase) * 4) / step
      return Math.abs(position - Math.round(position)) < 0.15
    })
    if (region.length < 5 || matches.length < 0.8 * region.length) return p
  }
  const triplets = p.beats.slice(1).filter((t, i) => {
    const ratio = (t - p.beats[i]) / step
    return Math.abs(ratio - 0.75) < 0.04 || Math.abs(ratio - 1.5) < 0.06
  })
  if (triplets.length > 0.6 * (p.beats.length - 1)) return p

  const start = phase + (Math.round(((p.beats[0] - phase) * 4) / step) * step) / 4
  const beats = []
  for (let t = start; t <= end + 0.2 * step; t += step) if (t >= 0) beats.push(t)
  if (beats.length < 12) return p
  // The old downbeats may disagree with the new pulse. Keep only those
  // supported nearby, without inventing a replacement time signature.
  const downbeats = p.downbeats?.filter((t) => {
    const index = Math.round((t - start) / step)
    return Math.abs(t - start - index * step) < 0.12 * step
  })
  return { ...p, beats, downbeats }
}
