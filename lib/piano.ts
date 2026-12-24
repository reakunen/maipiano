import { Mp3Encoder } from '@breezystack/lamejs'
import type { Score } from './score'

const rate = 32000
const release = Math.round(0.22 * rate)

// Generate the damped, slightly inharmonic partials of one struck key.
// Reuse the waveform for every occurrence of that key in the input.
function keyWave(pitch: number, length: number) {
  const hz = 440 * 2 ** ((pitch - 69) / 12)
  const wave = new Float32Array(length)
  const weights = [Math.min(1, hz / 95), 0.55, 0.32, 0.2, 0.13, 0.08, 0.03, 0.07, 0.03, 0.028, 0.012]
  const stiffness = 0.00013 + 0.00003 * (hz / 440) ** 2
  for (let i = 0; i < weights.length; i++) {
    const harmonic = i + 1
    const frequency = hz * harmonic * Math.sqrt(1 + stiffness * (harmonic ** 2 - 1))
    if (frequency >= rate * 0.46) break
    const damping = (0.8 + 0.0012 * hz) * (1 + i * 0.55)
    const decay = Math.exp(-damping / rate)
    // A decaying sine recurrence avoids computing sin for every sample.
    const angle = (2 * Math.PI * frequency) / rate
    const a = 2 * Math.cos(angle) * decay
    const b = decay * decay
    let last = (-weights[i] * Math.sin(angle)) / decay
    let sample = 0
    const stop = Math.min(length, Math.ceil((rate * 10) / damping))
    for (let j = 0; j < stop; j++) {
      wave[j] += sample
      const next = a * sample - b * last
      last = sample
      sample = next
    }
  }
  const attack = Math.round(0.004 * rate)
  for (let i = 0; i < Math.min(attack, length); i++) wave[i] *= i / attack
  return wave
}

export async function renderMp3(score: Score, maxSeconds = Infinity): Promise<Blob> {
  const framesPerBeat = (60 * rate) / score.bpm
  const cap = Math.ceil(maxSeconds * rate)
  const starts = new Map<number, { start: number; hold: number; velocity: number }[]>()
  let total = 0
  for (const n of score.notes) {
    const start = Math.round(n.start * framesPerBeat)
    if (start >= cap) continue
    const hold = Math.round(n.duration * framesPerBeat)
    total = Math.max(total, start + hold + release)
    const group = starts.get(n.pitch) ?? []
    group.push({ start, hold, velocity: Math.max(0, Math.min(n.velocity, 1)) })
    starts.set(n.pitch, group)
  }
  if (!total) throw new Error('There are no notes in this preview.')
  const mix = new Float32Array(Math.min(cap, total))
  let checkpoint = performance.now()
  const yieldUI = async () => {
    if (performance.now() - checkpoint < 36) return
    await new Promise((resolve) => setTimeout(resolve, 0))
    checkpoint = performance.now()
  }
  for (const [pitch, notes] of starts) {
    const longest = notes.reduce((max, n) => Math.max(max, n.hold), 0)
    const wave = keyWave(pitch, Math.min(10 * rate, longest + release))
    for (const { start, hold, velocity } of notes) {
      const length = Math.min(wave.length, mix.length - start, hold + release)
      for (let i = 0; i < length; i++) {
        const envelope = i < hold ? 1 : (1 - (i - hold) / release) ** 3
        mix[start + i] += velocity * wave[i] * envelope
      }
    }
    await yieldUI()
  }
  let peak = 0.01
  for (let i = 0; i < mix.length; i++) peak = Math.max(peak, Math.abs(mix[i]))
  const gain = (0.9 * 32767) / peak
  const fade = total > cap ? rate * 0.5 : 0
  const encoder = new Mp3Encoder(1, rate, 128)
  const parts: BlobPart[] = []
  const chunk = 1152 * 12
  for (let start = 0; start < mix.length; start += chunk) {
    const pcm = new Int16Array(Math.min(chunk, mix.length - start))
    for (let i = 0; i < pcm.length; i++) {
      const frame = start + i
      pcm[i] = gain * mix[frame] * (fade ? Math.min(1, (mix.length - frame) / fade) : 1)
    }
    parts.push(new Uint8Array(encoder.encodeBuffer(pcm)))
    await yieldUI()
  }
  parts.push(new Uint8Array(encoder.flush()))
  return new Blob(parts, { type: 'audio/mpeg' })
}
