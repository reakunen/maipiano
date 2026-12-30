import { bassPath } from './bass-phrasing'
import type { Performance } from './performance'
import type { Score } from './score'

type Event = Performance['notes'][number]

// Only name a triad when the separated bass holds the same root and the
// mix supplies its third and fifth on multiple subdivisions. A tune over
// a pedal, an inversion, or changing harmony can otherwise be ambiguous.
export function mixChords(
  frames: Float64Array[],
  slots: Map<number, Performance['notes']>,
  first: number,
): Score['chords'] {
  const chords: NonNullable<Score['chords']> = []
  for (let start = 0; start + 8 <= frames.length; start += 8) {
    const bar = frames.slice(start, start + 8)
    const bass = bar.flatMap((_, i) => {
      const note = slots.get(first + start + i)?.find((n) => n.source === 'bass' && n.confidence >= 0.5)
      return note ? [note.pitch % 12] : []
    })
    if (bass.length < 3 || new Set(bass).size !== 1) continue
    const root = bass[0]
    const energy = new Float64Array(12)
    const support = new Uint8Array(12)
    for (const frame of bar) {
      const classes = new Float64Array(12)
      for (let key = 46; key <= 84; key++) classes[(key - root) % 12] += frame[key]
      for (let k = 0; k < 12; k++) {
        energy[k] += classes[k]
        if (classes[k] >= 0.07) support[k]++
      }
    }
    const third = energy[3] > energy[4] ? 3 : 4
    // A sustained chord can be masked by passing tones. Allow a narrower
    // margin only if its third remains prominent and still wins this bar.
    const prior = chords.at(-1)
    const kind = third === 3 ? 'minor' : 'major'
    const continued =
      prior?.bar === start / 8 - 1 && prior.root === root && prior.kind === kind && support[third] >= 5
    if (
      support[third] < 3 ||
      support[7] < 3 ||
      energy[third] < (continued ? 1.05 : 1.25) * energy[7 - third] ||
      energy[7] < Math.max(...energy.slice(1)) * 0.7
    )
      continue
    chords.push({ bar: start / 8, root, kind })
  }
  return chords.length ? chords : undefined
}

// Spread a repeated low synth bass across the audible chord. Keep both
// anchors. Require a fresh peak backed by separated harmony or a
// recurring answer heard over different roots at this subdivision.
export function voiceBass(
  lower: Event[],
  chords: NonNullable<ReturnType<typeof mixChords>>,
  frames: Float64Array[],
  slots: Map<number, Event[]>,
  first: number,
  side: Float64Array[] | undefined,
  { origin, tick }: { origin: number; tick: number },
  transients: Float64Array[],
) {
  const line = new Map(lower.map((n) => [Math.round((n.start - origin) / tick), n]))
  // Look for periodic, quieter piano answers. A peak at the same
  // subdivision in several bars is more reliable than one isolated partial.
  function rise(i: number, key: number) {
    const current = frames[i][key]
    const lateral = side?.[i][key] ?? 0
    return Math.max(current - 2 * frames[i - 1][key], lateral - 2 * (side?.[i - 1][key] ?? 0))
  }
  const patterns = new Map<number, Set<number>>()
  function response(i: number, bass: number, step: number) {
    const key = bass + step
    const transient = transients[i][key] - transients[i - 1][key]
    // A low fundamental can be masked by the preceding bass. Check for a
    // brief attack at the octave and its partial in the same window.
    const pair = Math.min(transients[i][key + 12], frames[i][key + 12])
    const supported =
      step === 12 && frames[i][bass] < 0.03 && frames[i - 1][bass] > 0.1
        ? Math.max(pair, transients[i][key])
        : 0
    return Math.max(rise(i, key), rise(i, key + 12), step === 7 ? rise(i, key + 24) : 0, transient, supported)
  }
  for (const { bar, root } of chords) {
    const base = 8 * bar
    const anchor = line.get(first + base)?.pitch
    if (!anchor || anchor < 36 || anchor > 47 || anchor % 12 !== root) continue
    for (let i = 1; i < 7; i++) {
      if (line.has(first + base + i)) continue
      for (const step of [7, 12]) {
        const id = i * 16 + step
        if (response(base + i, anchor, step) >= 0.035) {
          if (!patterns.has(id)) patterns.set(id, new Set())
          patterns.get(id)!.add(root)
        }
      }
    }
  }
  const voicings = new Map<string, Set<number>>()
  for (const { bar, root, kind } of chords) {
    const id = root + kind
    if (!voicings.has(id)) voicings.set(id, new Set())
    for (let i = 0; i < 8; i++) {
      for (const n of slots.get(first + bar * 8 + i) ?? [])
        if (n.source === 'harmony' && n.confidence >= 0.5) voicings.get(id)!.add(n.pitch % 12)
    }
  }
  for (const { bar, root, kind } of chords) {
    const start = first + bar * 8
    const beats = Array.from({ length: 8 }, (_, i) => start + i)
    const run = beats.filter((i) => line.has(i))
    const bass = line.get(start)?.pitch
    if (
      bass === undefined ||
      bass < 36 ||
      bass > 47 ||
      bass % 12 !== root ||
      run.length < 4 ||
      run.some((i) => line.get(i)!.pitch !== bass || line.get(i)!.source !== 'bass')
    )
      continue
    const pitches = voicings.get(root + kind)!
    const third = kind === 'minor' ? 3 : 4
    const choices = new Map<number, number[]>()
    for (let slot = start + 1; slot < run.at(-1)!; slot++) {
      const group = slots.get(slot) ?? []
      const power = frames[slot - first],
        prior = frames[slot - first - 1]
      const ceiling = Math.min(59, ...group.filter((n) => n.source === 'lead').map((n) => n.pitch))
      if (line.has(slot)) {
        if ((slot - start) % 2 === 0) continue
        const supported = [third, 7, 12, 12 + third]
          .map((step) => bass + step)
          .filter(
            (pitch) =>
              pitch < ceiling &&
              pitches.has(pitch % 12) &&
              power[pitch] > 0.07 &&
              power[pitch] - prior[pitch] > 0.035,
          )
          .sort((a, b) => power[b] - power[a])
        if (supported.length) choices.set(slot, supported)
      } else {
        // Let the left hand answer in a lower octave only when a harmony
        // onset is actually audible in the gap after a bass attack.
        const previous = line.get(slot - 1)
        if (!previous || (!run.includes(slot - 1) && !run.includes(slot + 1))) continue
        const wide = side?.[slot - first]
        const lastWide = side?.[slot - first - 1]
        const answer = group
          .filter(
            (n) =>
              n.source === 'harmony' &&
              n.confidence >= 0.35 &&
              n.pitch > bass + 12 &&
              n.pitch < 90 &&
              [0, 7].includes((n.pitch - bass) % 12) &&
              ((power[n.pitch] > 0.1 && power[n.pitch] - prior[n.pitch] > 0.05) ||
                (wide && lastWide && wide[n.pitch] > 0.14 && wide[n.pitch] - lastWide[n.pitch] > 0.08)),
          )
          .sort((a, b) => b.confidence * power[b.pitch] - a.confidence * power[a.pitch])[0]
        // Recover a missed offbeat only if the fifth attacks in two
        // registers together and the separated harmony confirms its class.
        const fifth = bass + 7
        const paired =
          pitches.has(fifth % 12) &&
          power[fifth] > 0.12 &&
          power[fifth] - prior[fifth] > 0.08 &&
          power[fifth + 12] > 0.1 &&
          power[fifth + 12] - prior[fifth + 12] > 0.03
        const supported = [7, 12].filter((step) => {
          const i = slot - first
          const heard = response(i, bass, step)
          const recurring = (patterns.get((slot - start) * 16 + step)?.size ?? 0) >= 2
          if (choices.get(slot - 1)?.every((p) => p === bass + step)) return false
          return (
            bass + step < ceiling &&
            recurring &&
            heard >= 0.035 &&
            (step === 12 || pitches.has(fifth % 12)) &&
            (choices.has(slot - 1) || heard > 0.14)
          )
        })
        if (answer) supported.unshift((answer.pitch - bass) % 12 || 12)
        if (paired) supported.unshift(7)
        const options = [...new Set(supported.map((step) => bass + step))].filter((p) => p < ceiling)
        if (options.length) {
          choices.set(slot, options)
          line.set(slot, {
            confidence: answer?.confidence ?? 0.5,
            source: 'bass',
            pitch: options[0],
            start: previous.start + tick,
            duration: tick,
            velocity: previous.velocity * 0.8,
          })
        }
      }
    }
    // Rank whole phrases rather than choosing the loudest tone at each
    // onset. Bass anchors, existing answers and hand reach are constraints.
    const attacks = beats.filter((i) => line.has(i))
    const path = bassPath(attacks.map((i) => choices.get(i) ?? [line.get(i)!.pitch]))
    if (!path) {
      for (const slot of attacks) if (!run.includes(slot)) line.delete(slot)
      continue
    }
    for (const [k, i] of attacks.entries()) {
      const n = line.get(i)!
      if (n.pitch === path[k]) continue
      n.pitch = path[k]
      n.velocity *= 0.82
    }
  }
  return [...line.values()].sort((a, b) => a.start - b.start)
}
