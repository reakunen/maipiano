import FFT from 'fft.js'
import type { Performance } from './performance'
import { writtenLength } from './rhythm'

type Event = Performance['notes'][number]

// Use a common pulse only for dense, clipped mixes with strong evidence for a
// straight eighth-note grid. Leave rubato, swing and faster patterns alone.
function steadyGrid({ beats, notes }: Performance) {
  if (beats.length < 12 || notes.length < 24) return
  const period = (beats.at(-1)! - beats[0]) / (beats.length - 1)
  if (period < 0.38 || period > 0.95) return
  if (beats.some((t, i) => Math.abs(t - beats[0] - i * period) > period * 0.1)) return
  const harmony = notes.filter((n) => n.source === 'harmony')
  if (
    harmony.length < beats.length ||
    harmony.filter((n) => n.duration < period * 0.25).length < harmony.length * 0.35
  )
    return
  const tick = period / 2
  const shifts = harmony
    .map((n) => {
      const position = (n.start - beats[0]) / tick
      return position - Math.round(position)
    })
    .sort((a, b) => a - b)
  const center = shifts[Math.floor(shifts.length / 2)]
  if (shifts.filter((x) => Math.abs(x - center) <= 0.17).length < shifts.length * 0.7) return
  return { tick, origin: beats[0] + center * tick }
}

// Find actual spectral peaks instead of sampling only the exact frequency of
// each piano key. Estimate tuning from the circular mean of their deviations.
function measure(pcm: Int16Array, channels: number, times: number[], tick: number) {
  const fft = new FFT(16384)
  const window = new Float64Array(fft.size)
  const output = fft.createComplexArray()
  const bins = new Float64Array(900)
  let x = 0,
    y = 0,
    weight = 0
  // Sample the body of each note after the percussion transient.
  const frames = times.map((time) => {
    const start = Math.round((time + Math.min(0.09, tick * 0.28)) * 44100)
    const size = Math.floor(Math.min(Math.min(0.24, tick * 0.7) * 44100, pcm.length / channels - start) / 2)
    if (size < 1600) return []
    window.fill(0)
    let total = 0
    for (let i = 0; i < size; i++) {
      const pos = (start + i * 2) * channels
      const signal =
        (pcm[pos] + pcm[pos + channels] + pcm[pos + channels - 1] + pcm[pos + 2 * channels - 1]) / 131072
      window[i] = signal * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
      total += window[i] ** 2
    }
    if (total / size < 1e-7) return []
    fft.realTransform(output, window)
    const peaks = []
    for (let i = 0; i < bins.length; i++)
      bins[i] = Math.hypot(output[2 * i], output[2 * i + 1]) / Math.sqrt(total * size)
    for (let i = 50; i < bins.length - 1; i++) {
      const a = bins[i - 1],
        b = bins[i],
        c = bins[i + 1]
      if (b < 0.03 || b <= a || b <= c) continue
      const frequency = ((i + (0.5 * (a - c)) / (a - 2 * b + c)) * 22050) / fft.size
      const pitch = 69 + 12 * Math.log2(frequency / 440)
      peaks.push({ pitch, strength: b })
      if (pitch >= 55) {
        x += b * Math.cos(2 * Math.PI * pitch)
        y += b * Math.sin(2 * Math.PI * pitch)
        weight += b
      }
    }
    return peaks
  })
  const tuning = Math.hypot(x, y) > weight * 0.3 ? Math.atan2(y, x) / (2 * Math.PI) : 0
  return frames.map((peaks) => {
    const power = new Float64Array(90)
    for (const { pitch, strength } of peaks) {
      const key = Math.round(pitch - tuning)
      if (key >= 36 && key < 90) power[key] = Math.max(power[key], strength)
    }
    return power
  })
}

// Follow the best supported line through each phrase. A bright overtone
// should not pull the hand up an octave for a single note and back again.
type Candidate = { note: Event; weight: number }
type Path = { note: Event; total: number; previous?: Path }

function melody(groups: Candidate[][]) {
  const line: Event[] = []
  let paths: Path[] = []
  function finish() {
    if (!paths.length) return
    const phrase = []
    let path: Path | undefined = paths.reduce((a, b) => (a.total > b.total ? a : b))
    while (path) {
      phrase.push(path.note)
      path = path.previous
    }
    line.push(...phrase.reverse())
    paths = []
  }
  for (const group of groups) {
    if (paths.length && group[0].note.start - paths[0].note.start > 0.9) finish()
    paths = group.map(({ note, weight }) => {
      let total = -Infinity
      let previous: Path | undefined
      for (const path of paths) {
        const jump = Math.abs(note.pitch - path.note.pitch)
        const score = path.total + weight - 0.019 * Math.max(0, jump - 5)
        if (score > total) {
          total = score
          previous = path
        }
      }
      return { note, total: previous ? total : weight, previous }
    })
  }
  finish()
  return line
}

// Find the typical sound of repeated chords at the same bass pitch
// and beat subdivision. Never suppress a lone repeated melody tone.
function accompaniment(frames: Float64Array[], slots: Map<number, Event[]>, first: number) {
  const profiles = new Map<number, number[]>()
  for (let i = 0; i < frames.length; i++) {
    const slot = i + first
    const bass = slots.get(slot)?.find((n) => n.source === 'bass')
    if (!bass) continue
    const id = 2 * bass.pitch + Math.abs(slot % 2)
    if (!profiles.has(id)) profiles.set(id, [])
    profiles.get(id)!.push(i)
  }
  const backing = new Map<number, Float64Array>()
  for (const indices of profiles.values()) {
    if (indices.length < 6) continue
    const median = new Float64Array(90)
    for (let k = 55; k <= 88; k++) {
      const values = indices.map((i) => frames[i][k]).sort((a, b) => a - b)
      median[k] = values[Math.floor(values.length / 2)]
    }
    if (median.filter((x) => x > 0.045).length >= 2) for (const i of indices) backing.set(i, median)
  }
  return backing
}

export function clarifyMix(p: Performance, pcm: ArrayBuffer, channels: 1 | 2): Performance {
  const grid = steadyGrid(p)
  if (!grid) return p
  const { origin, tick } = grid
  const samples = new Int16Array(pcm)
  const end = samples.length / channels / 44100
  const slots = new Map<number, Event[]>()
  for (const n of p.notes) {
    const i = Math.round((n.start - (n.source === 'bass' ? p.beats[0] : origin)) / tick)
    if (!slots.has(i)) slots.set(i, [])
    slots.get(i)!.push(n)
  }
  const groups: Candidate[][] = [],
    lower: Event[] = []
  const first = Math.max(Math.round(-origin / tick), Math.min(0, ...slots.keys()))
  const times = Array.from({ length: Math.ceil((end - origin) / tick) - first }, (_, i) =>
    Math.max(0, origin + (first + i) * tick),
  )
  const frames = measure(samples, channels, times, tick)
  const support = new Map<number, number[]>()
  for (const [slot, group] of slots) {
    const power = frames[slot - first]
    if (!power) continue
    for (const n of group) {
      if (n.source !== 'bass' || n.pitch >= 36) continue
      if (!support.has(n.pitch)) support.set(n.pitch, [])
      support.get(n.pitch)!.push(power[n.pitch + 12])
    }
  }
  const octave = new Set(
    [...support]
      .filter(([, values]) => values.filter((v) => v > 0.07).length >= values.length / 3)
      .map(([pitch]) => pitch),
  )
  const backing = accompaniment(frames, slots, first)
  const previous = (i: number, pitch: number) => frames[i - 1]?.[pitch] ?? 0
  for (const [i, start] of times.entries()) {
    const group = slots.get(i + first) ?? []
    const power = frames[i]
    if (!power.some((x) => x > 0)) continue
    const bass = group.filter((n) => n.source === 'bass').sort((a, b) => b.confidence - a.confidence)[0]
    if (bass) {
      // Prefer a clearly audible upper octave for sub-bass, consistent across attacks.
      const pitch = octave.has(bass.pitch) ? bass.pitch + 12 : bass.pitch
      lower.push({ ...bass, start, pitch })
    } else {
      // A broken chord can alternate the bass stem with lower piano attacks.
      // Keep a reachable answer only when the recording confirms a fresh attack.
      const anchor = lower.at(-1)
      if (anchor?.source === 'bass' && start - anchor.start < 1.5 * tick) {
        const answer = group
          .filter(
            ({ source, pitch, confidence }) =>
              source === 'harmony' &&
              confidence >= 0.55 &&
              pitch >= 36 &&
              pitch < 55 &&
              Math.abs(pitch - anchor.pitch) <= 12 &&
              power[pitch] > 0.065 &&
              power[pitch] - previous(i, pitch) > 0.035 &&
              !group.some((n) => n.source === 'lead' && n.pitch <= pitch),
          )
          .sort((a, b) => b.confidence * power[b.pitch] - a.confidence * power[a.pitch])[0]
        if (answer) lower.push({ ...answer, start })
      }
    }
    const voice = group
      .filter((n) => n.source === 'lead' && n.duration >= tick * 0.55 && n.confidence >= 0.6)
      .sort((a, b) => b.duration - a.duration)[0]
    if (voice) {
      groups.push([{ note: { ...voice, start, duration: Math.max(voice.duration, tick * 0.84) }, weight: 1 }])
      continue
    }
    const candidates: Candidate[] = []
    for (let pitch = 55; pitch <= 88; pitch++) {
      const strength = power[pitch]
      if (strength < 0.04 || strength < power[pitch - 1] || strength < power[pitch + 1]) continue
      const detected = group.find((n) => n.source === 'harmony' && n.pitch === pitch)
      const profile = backing.get(i)
      const attack = strength - previous(i, pitch)
      const evidence = strength - (profile?.[pitch] ?? 0)
      if (!detected && (evidence < 0.055 || (attack < 0.015 && strength < 0.095))) continue
      if (profile && evidence < 0.095 && (!detected || detected.duration < tick * 0.55)) continue
      const weight =
        evidence + 0.2 * attack + (detected ? 0.09 * detected.confidence : 0) + (pitch >= 65 ? 0.065 : 0)
      if (weight <= 0) continue
      const chosen = detected
        ? { ...detected, start, duration: Math.max(detected.duration, tick * 0.84) }
        : {
            source: 'harmony',
            start,
            pitch,
            duration: Math.min(tick, end - start),
            velocity: Math.min(0.9, 0.45 + strength),
            confidence: Math.min(0.8, 2 * strength),
          }
      candidates.push({ note: { ...chosen, source: 'lead' }, weight })
    }
    if (candidates.length) groups.push(candidates)
  }
  const upper = melody(groups)
  if (upper.length < p.beats.length / 2 || lower.length < p.beats.length / 3) return p
  // An improvement in readability mustn't come at the cost of a missing section.
  const original = [...p.notes].sort((a, b) => a.start - b.start)
  const merged = [...upper, ...lower].sort((a, b) => a.start - b.start)
  let cursor = 0
  for (const n of original) {
    if (n.confidence < 0.6 || n.duration < 0.08) continue
    while (cursor < merged.length && merged[cursor].start < n.start - tick * 2) cursor++
    if (cursor === merged.length || merged[cursor].start > n.start + tick * 2) return p
  }
  // Bass stem levels often exceed the lead. Keep the phrase dynamics
  // while moving the accompaniment below the melody in piano playback.
  for (const n of lower) n.velocity *= 0.68
  for (const n of upper) n.velocity = Math.sqrt(n.velocity)
  const inner: Event[] = []
  for (const line of [upper, lower]) {
    for (let i = 0; i < line.length; i++) {
      const n = line[i]
      const index = Math.round((n.start - origin) / tick)
      const beat = (index - first) / 2
      const gap = line[i + 1] ? Math.round((line[i + 1].start - n.start) / tick) / 2 : Infinity
      // Follow the audible bass through a missed release only when the
      // same pitch continues in the intervening half-beat.
      if (
        line === lower &&
        gap === 1 &&
        line[i + 1]?.pitch === n.pitch &&
        frames[index - first + 1]?.[n.pitch] > 0.055
      )
        n.duration = 2 * tick
      // Let the melody ring through a backing chord when the same key is
      // still audible above the accompaniment. Never bridge a silent slot.
      const next = index - first + 1
      if (
        line === upper &&
        gap >= 1 &&
        n.duration < 2 * tick &&
        (frames[next]?.[n.pitch] ?? 0) - (backing.get(next)?.[n.pitch] ?? 0) > 0.04
      )
        n.duration = 2 * tick
      const length = writtenLength(beat, gap, n.duration / (2 * tick))
      n.duration = Math.min(end - n.start, Math.min(gap, length) * 2 * tick)
      if (line === upper) {
        // Keep only a consonant inner tone supported by both the detector
        // and the spectrum at the same attack, within a single octave.
        const other = slots
          .get(index)
          ?.filter(
            (o) =>
              o.source === 'harmony' &&
              [3, 4, 5, 7, 8, 9, 12].includes(n.pitch - o.pitch) &&
              o.pitch >= 55 &&
              o.confidence >= 0.4 &&
              frames[index - first]?.[o.pitch] > 0.065,
          )
          .sort((a, b) => b.confidence - a.confidence)[0]
        if (other) inner.push({ ...other, start: n.start, duration: n.duration, velocity: n.velocity * 0.7 })
      }
    }
  }
  // Quantization must use the same pulse as the aligned notes. Reusing the
  // detector's original beat jitter can turn straight eighths into sixteenths.
  const beats = p.beats.map((_, i) => origin + 2 * i * tick).filter((t) => t >= 0 && t < end)
  return { ...p, beats, notes: [...upper, ...inner, ...lower].sort((a, b) => a.start - b.start) }
}
