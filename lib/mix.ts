import FFT from 'fft.js'
import { arrangeVocals } from './vocal-arrangement'
import { connectionProbability } from './bass-phrasing'
import { mixChords, voiceBass } from './mix-harmony'
import { strongestLead, type Performance } from './performance'
import { inferMeter } from './quantize'
import { writtenLength } from './rhythm'
import { phrasePreference } from './voice-leading'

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
function measure(
  pcm: Int16Array,
  channels: number,
  times: number[],
  tick: number,
  side = false,
  attack = false,
) {
  const fft = new FFT(16384)
  const window = new Float64Array(fft.size)
  const output = fft.createComplexArray()
  const bins = new Float64Array(900)
  let x = 0,
    y = 0,
    weight = 0
  // The stereo difference cancels centered percussion, revealing the attack.
  // In the mono sum wait for the transient to pass before measuring the body.
  const frames = times.map((time) => {
    const start = Math.round((time + (side || attack ? 0 : Math.min(0.09, tick * 0.28))) * 44100)
    const size = Math.floor(Math.min(Math.min(0.24, tick * 0.7) * 44100, pcm.length / channels - start) / 2)
    if (size < 1600) return []
    window.fill(0)
    let total = 0,
      center = 0
    for (let i = 0; i < size; i++) {
      const pos = (start + i * 2) * channels
      const left = pcm[pos] + pcm[pos + channels]
      const right = pcm[pos + channels - 1] + pcm[pos + 2 * channels - 1]
      const signal = (side ? left - right : left + right) / 131072
      const taper = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)
      window[i] = signal * taper
      if (side) center += (((left + right) / 131072) * taper) ** 2
      total += window[i] ** 2
    }
    // Near-mono recordings can have tiny residuals from encoding. Don't
    // normalize those into lead candidates.
    if (total / size < 1e-7 || total < center * 0.001) return []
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

export function clarifyMix(
  p: Performance, pcm: ArrayBuffer, channels: 1 | 2, applied?: (pass: 'dense' | 'vocal') => void,
): Performance {
  const samples = new Int16Array(pcm)
  const end = samples.length / channels / 44100
  const vocal = arrangeVocals(p, end, (times,tick) => measure(samples,channels,times,tick))
  if (vocal) {
    applied?.('vocal')
    return vocal
  }
  const grid = steadyGrid(p)
  if (!grid) return p
  const { origin, tick } = grid
  const slots = new Map<number, Event[]>()
  for (const n of p.notes) {
    const i = Math.round((n.start - (n.source === 'bass' ? p.beats[0] : origin)) / tick)
    if (!slots.has(i)) slots.set(i, [])
    slots.get(i)!.push(n)
  }
  const groups: Candidate[][] = []
  const bassAnchors = new Map<number, number>()
  const leadAnchors = new Map<number, number>()
  const isLead = (n: Event) => n.source === 'lead' && n.duration >= tick * 0.55 && n.confidence >= 0.6
  for (const [slot, group] of slots) {
    const bass = group.filter((n) => n.source === 'bass')
    const leads = group.filter(isLead)
    if (bass.length === 1 && bass[0].confidence >= 0.6) bassAnchors.set(slot, bass[0].pitch)
    if (leads.length === 1) leadAnchors.set(slot, leads[0].pitch)
  }
  let lastVoice: Event | undefined
  const bassLine: Event[] = []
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
  const side = channels === 2 ? measure(samples, channels, times, tick, true) : undefined
  const sideBacking = side && accompaniment(side, slots, first)
  // A repeated backing pattern may have a missing bass hit. Borrow a nearby
  // profile only on a subdivision with recurring chords on most beats.
  const busy = [0, 1].map(
    (phase) => [...backing.keys()].filter((i) => i % 2 === phase).length > frames.length / 4,
  )
  function profileAt(profiles: Map<number, Float64Array>, i: number) {
    if (profiles.has(i) || !busy[i % 2]) return profiles.get(i)
    return profiles.get(i + 2) ?? profiles.get(i - 2)
  }
  const previous = (i: number, pitch: number) => frames[i - 1]?.[pitch] ?? 0
  for (const [i, start] of times.entries()) {
    const group = slots.get(i + first) ?? []
    const power = frames[i]
    const lateral = side?.[i]?.some((x) => x > 0) ? side[i] : undefined
    if (!lateral && !power.some((x) => x > 0)) continue
    const bassCandidates = group.filter((n) => n.source === 'bass').sort((a, b) => b.confidence - a.confidence)
    let bass = bassCandidates[0]
    if (bassCandidates.length === 2) {
      const other = bassCandidates[1]
      const bias = phrasePreference('bass', other.pitch, bass.pitch, i + first, bassAnchors)
      if (other.confidence + 0.06 * bias > bass.confidence) bass = other
    }
    if (bass) {
      // Prefer a clearly audible upper octave for sub-bass, consistent across attacks.
      const pitch = octave.has(bass.pitch) ? bass.pitch + 12 : bass.pitch
      bassLine.push({ ...bass, start, pitch })
    } else {
      // A broken chord can alternate the bass stem with lower piano attacks.
      // Keep a reachable answer only when the recording confirms a fresh attack.
      const anchor = bassLine.at(-1)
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
        if (answer) bassLine.push({ ...answer, start })
      }
    }
    const leads = group.filter(isLead)
    const preference = leads.length === 2
      ? phrasePreference('lead', leads[0].pitch, leads[1].pitch, i + first, leadAnchors)
      : 0
    const voice = strongestLead(
      leads,
      lastVoice && start - lastVoice.start - lastVoice.duration < 0.5 ? lastVoice.pitch : undefined,
      preference,
    )
    // A short vocal pitch estimate can follow a lower octave when
    // the upper line is sustained in stereo.
    if (voice && !(voice.duration < tick && (lateral?.[voice.pitch + 12] ?? 0) > 0.18)) {
      lastVoice = voice
      groups.push([{ note: { ...voice, start, duration: Math.max(voice.duration, tick * 0.84) }, weight: 1 }])
      continue
    }
    const candidates: Candidate[] = []
    const busyBeat = busy[i % 2] && !busy[1 - (i % 2)]
    const ambient = sideBacking && profileAt(sideBacking, i)
    const profile = lateral ? profileAt(backing, i) : backing.get(i)
    const prior = groups.at(-1)
    for (let pitch = 55; pitch <= 88; pitch++) {
      const mid = power[pitch]
      const wide = lateral?.[pitch] ?? 0
      const harmonic = lateral?.[pitch + 12] ?? 0
      // A strong upper partial helps rank a weak fundamental, but cannot
      // create a note by itself.
      const stereo = wide >= 0.16 || (harmonic >= 0.09 && wide + mid >= 0.065)
      if (!stereo && (mid < 0.04 || mid < power[pitch - 1] || mid < power[pitch + 1])) continue
      const wideSupport = wide - (ambient?.[pitch] ?? 0) + 0.8 * (harmonic - (ambient?.[pitch + 12] ?? 0))
      const detected = group.find((n) => n.source === 'harmony' && n.pitch === pitch)
      if (!detected && end - start < tick * 0.75) continue
      const attack = mid - previous(i, pitch)
      const evidence = mid - (profile?.[pitch] ?? 0)
      if (!stereo && !detected && (evidence < 0.055 || (attack < 0.015 && mid < 0.095))) continue
      // Be conservative on the backing subdivision. A repeated chord
      // under a held melody is not a new melodic attack.
      if (profile && busyBeat && lateral) {
        const repeat =
          prior &&
          start - prior[0].note.start < tick * 1.5 &&
          prior.some((c) => c.note.pitch === pitch && c.weight > 0.15)
        const reinforced = harmonic > 0.075 && mid > 0.065 && profile[pitch] < 0.06 && attack > 0.04
        const fresh = evidence >= 0.095 && (detected || mid >= 0.2)
        const doubled =
          detected &&
          wide >= 0.3 &&
          mid >= 0.2 &&
          wideSupport > 0.1 &&
          (profile[pitch] > 0.15 || evidence >= 0.095)
        if (!fresh && !reinforced && !doubled) continue
        if (repeat && evidence < 0.2 && !doubled) continue
        if (pitch < 60 || (pitch < 65 && !detected)) continue
      } else if (
        profile &&
        evidence < 0.095 &&
        (!detected || detected.duration < tick * 0.55) &&
        !(stereo && (wideSupport >= 0.15 || wide >= 0.3))
      )
        continue
      const strength = Math.max(mid, stereo ? 0.45 * (wide + harmonic) : 0)
      const weight =
        (harmonic > 0.25 && harmonic > wide && pitch < 60 ? -0.2 : 0) +
        (pitch >= 60 && mid > 0.045 && harmonic >= 0.075 ? 0.07 : 0) +
        evidence +
        0.2 * attack +
        (detected ? 0.06 * detected.confidence : 0) +
        (pitch >= 65 ? 0.065 : 0) +
        (stereo ? 0.55 * wideSupport : 0)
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
    // Only use isolated vocal detections as context for spectral alternatives.
    if (candidates.length === 2) {
      const [a, b] = candidates
      const bias = 0.03 * phrasePreference('lead', a.note.pitch, b.note.pitch, i + first, leadAnchors)
      a.weight += bias
      b.weight -= bias
    }
    if (candidates.length) groups.push(candidates)
  }
  const upper = melody(groups).filter((n, i, line) => {
    const a = line[i - 1],
      b = line[i + 1]
    if (!a || !b || b.start - a.start > 2.1 * tick) return true
    const slot = Math.round((n.start - origin) / tick) - first
    if (!side?.[slot]?.some((x) => x > 0)) return true
    // One short octave plunge under a still-audible lead is often
    // the vocal fundamental bleeding through the sustained top note.
    if (a.pitch === b.pitch && a.pitch - n.pitch === 12 && side[slot][a.pitch] >= 0.2) return false
    // A distinct, confident lead onset can be a real repeated note even
    // when a backing chord sounds at the same subdivision.
    if (
      slots
        .get(slot + first)
        ?.some(
          (o) =>
            o.source === 'lead' && o.pitch === n.pitch && o.confidence >= 0.8 && o.duration >= tick * 0.55,
        )
    )
      return true
    const bed = backing.get(slot)
    if (!bed || !busy[slot % 2] || busy[1 - (slot % 2)]) return true
    // Avoid a brief leap into the backing chord and back. On that
    // subdivision a held lead can also produce a spurious repeat.
    if (n.confidence < 0.5 && Math.min(Math.abs(a.pitch - n.pitch), Math.abs(b.pitch - n.pitch)) > 7)
      return false
    if (bed[n.pitch] <= 0.07) return true
    // Keep deliberate repeated-note runs when adjacent beats also double.
    const pair = (j: number) =>
      line[j] &&
      line[j + 1] &&
      line[j].pitch === line[j + 1].pitch &&
      line[j + 1].start - line[j].start < 1.5 * tick
    if (a.pitch === n.pitch) return !!(pair(i - 3) || pair(i + 1))
    return n.pitch !== b.pitch || n.confidence >= 0.8
  })
  if (upper.length < p.beats.length / 2 || bassLine.length < p.beats.length / 3) return p
  const downbeat = Math.round((Math.min(upper[0].start, bassLine[0].start) - origin) / tick)
  const aligned = frames.slice(downbeat - first)
  // A steady waltz can also have a strong eighth-note grid. Keep its
  // accompaniment intact instead of grouping the bass every four beats.
  const meter = inferMeter(
    [...upper, ...bassLine].map((n) => ({
      ...n,
      start: (Math.round((n.start - origin) / tick) - downbeat) / 2,
      duration: n.duration / (2 * tick),
    })),
  )
  const chords = meter === 4 ? mixChords(aligned, slots, downbeat) : undefined
  const lower = chords
    ? voiceBass(
        bassLine,
        chords,
        aligned,
        slots,
        downbeat,
        side?.slice(downbeat - first),
        grid,
        measure(samples, channels, times.slice(downbeat - first), tick, false, true),
      )
    : bassLine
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
  const bassCeiling = new Uint8Array(frames.length)
  for (const n of lower) bassCeiling[Math.round((n.start - origin) / tick) - first] = n.pitch
  const inner: Event[] = []
  for (const line of [upper, lower]) {
    for (let i = 0; i < line.length; i++) {
      const n = line[i]
      const index = Math.round((n.start - origin) / tick)
      const beat = (index - first) / 2
      const gap = line[i + 1] ? Math.round((line[i + 1].start - n.start) / tick) / 2 : Infinity
      // The delayed analysis window excludes the initial transient. Keep
      // an eighth when the bass is still strong after a clipped detection.
      if (line === lower && n.duration < tick && frames[index - first]?.[n.pitch] > 0.07) n.duration = tick
      // Allow a clipped bass note to ring through one subdivision when
      // the next attack is on time and the recording still carries the tone.
      if (line === lower && gap === 1) {
        const next = index - first + 1
        const power = frames[next]
        const same = line[i + 1]?.pitch === n.pitch
        const audible = (key: number) => Math.max(power?.[key] ?? 0, side?.[next]?.[key] ?? 0)
        const connection = connectionProbability(line, i)
        const continued =
          audible(n.pitch) > 0.04 ||
          audible(n.pitch + 12) > 0.055 ||
          (audible(n.pitch + 24) > 0.05 && (audible(n.pitch + 12) > 0.03 || audible(n.pitch + 36) > 0.04))
        if ((same && power?.[n.pitch] > 0.055) || (continued && connection > 0.6)) n.duration = 2 * tick
      }
      // The stereo image can sustain a lead after its centred component
      // vanishes under a chord. Follow only consecutive audible half-beats,
      // bounded by the next onset and by a two-beat phrase window.
      if (line === upper) {
        for (let step = 1; step < Math.min(4, gap * 2); step++) {
          const next = index - first + step
          const power = frames[next]?.[n.pitch] ?? 0
          const lateral = side?.[next]?.[n.pitch] ?? 0
          const bed = backing.get(next)?.[n.pitch] ?? 0
          if (power - bed < 0.04 && lateral < 0.08 && !(power >= 0.055 && lateral >= 0.035)) break
          n.duration = Math.max(n.duration, (step + 1) * tick)
        }
      }
      const length = writtenLength(beat, gap, n.duration / (2 * tick))
      n.duration = Math.min(end - n.start, Math.min(gap, length) * 2 * tick)
      if (line === upper) {
        const frame = index - first
        const group = slots.get(index) ?? []
        // Doubling is optional. Require a real lower component at the
        // same attack, and leave room between it and the moving bass.
        const below = n.pitch - 12
        const lowPower = Math.max(frames[frame][below], side?.[frame]?.[below] ?? 0)
        const independent = group.some((o) => o.pitch === below && o.confidence >= 0.4)
        const fresh = lowPower - (backing.get(frame)?.[below] ?? 0) >= 0.035
        if (
          below >= 59 &&
          lowPower >= 0.035 &&
          (independent || (fresh && (side?.[frame]?.[n.pitch] ?? 0) >= 0.14)) &&
          (bassCeiling[frame] ?? 0) < below - 2
        ) {
          inner.push({ ...n, source: 'harmony', pitch: below, velocity: n.velocity * 0.62 })
          continue
        }
        const other = group
          .filter(
            (o) =>
              o.source === 'harmony' &&
              [3, 4, 5, 7, 8, 9, 12].includes(n.pitch - o.pitch) &&
              o.pitch >= 55 &&
              o.pitch > (bassCeiling[frame] ?? 0) + 2 &&
              o.confidence >= 0.4 &&
              o.duration >= tick * 0.5 &&
              frames[frame][o.pitch] > 0.065,
          )
          .sort((a, b) => b.confidence - a.confidence)[0]
        if (other)
          inner.push({
            ...other,
            start: n.start,
            duration: Math.min(n.duration, other.duration),
            velocity: n.velocity * 0.7,
          })
      }
    }
  }
  // Quantization must use the same pulse as the aligned notes. Reusing the
  // detector's original beat jitter can turn straight eighths into sixteenths.
  const beats = p.beats.map((_, i) => origin + 2 * i * tick).filter((t) => t >= 0 && t < end)
  applied?.('dense')
  return { ...p, beats, chords, notes: [...upper, ...inner, ...lower].sort((a, b) => a.start - b.start) }
}
