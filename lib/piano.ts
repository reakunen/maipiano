import { Mp3Encoder } from '@breezystack/lamejs'
import { scoreSeconds } from './tempo'
import type { Score } from './score'

const rate = 32000
const release = Math.round(0.38 * rate)

// An MP3 bank of isolated Steinway B notes. Keep the decoded PCM for later
// previews and exports, but only load it when the first note is requested.
async function loadPiano() {
  const [{ default: bank }, { MPEGDecoder }] = await Promise.all([
    import('./steinway.json'),
    import('mpg123-decoder'),
  ])
  const decoder = new MPEGDecoder()
  await decoder.ready
  try {
    const audio = decoder.decode(Uint8Array.from(atob(bank.mp3), (char) => char.charCodeAt(0)))
    if (audio.sampleRate !== rate || audio.errors.length) throw new Error('Unable to load the piano.')
    const size = rate * bank.seconds
    // Raw LAME stream with 576 encoder + 529 decoder delay samples.
    const pcm = audio.channelData[0].subarray(1105)
    return bank.keys.map((pitch, i) => ({ pitch, wave: pcm.subarray(i * size, (i + 1) * size) }))
  } finally {
    decoder.free()
  }
}
let instrument: ReturnType<typeof loadPiano> | undefined
function keyWave(bank: Awaited<ReturnType<typeof loadPiano>>, pitch: number, length: number) {
  const sample = bank.reduce((best, next) =>
    Math.abs(next.pitch - pitch) < Math.abs(best.pitch - pitch) ? next : best,
  )
  const step = 2 ** ((pitch - sample.pitch) / 12)
  const wave = new Float32Array(Math.min(length, Math.floor((sample.wave.length - 1) / step)))
  for (let i = 0; i < wave.length; i++) {
    const at = i * step
    const start = Math.floor(at)
    wave[i] = sample.wave[start] + (sample.wave[start + 1] - sample.wave[start]) * (at - start)
  }
  return wave
}

async function mixPiano(score: Score, maxSeconds: number) {
  const frame = (beat: number) => Math.round(scoreSeconds(score, beat) * rate)
  const cap = Math.ceil(maxSeconds * rate)
  const starts = new Map<number, { start: number; hold: number; velocity: number }[]>()
  let total = 0
  for (const n of score.notes) {
    const start = frame(n.start)
    if (start >= cap) continue
    const hold = frame(n.start + n.duration) - start
    total = Math.max(total, start + hold + release)
    const group = starts.get(n.pitch) ?? []
    group.push({ start, hold, velocity: Math.max(0, Math.min(n.velocity, 1)) })
    starts.set(n.pitch, group)
  }
  if (!total) throw new Error('There are no notes in this preview.')
  instrument ??= loadPiano().catch((error) => {
    instrument = undefined
    throw error
  })
  const bank = await instrument
  const mix = new Float32Array(Math.min(cap, total))
  let checkpoint = performance.now()
  const yieldUI = async () => {
    if (performance.now() - checkpoint < 36) return
    await new Promise((resolve) => setTimeout(resolve, 0))
    checkpoint = performance.now()
  }
  for (const [pitch, notes] of starts) {
    const longest = notes.reduce((max, n) => Math.max(max, n.hold), 0)
    const wave = keyWave(bank, pitch, longest + release)
    for (const { start, hold, velocity } of notes) {
      const length = Math.min(wave.length, mix.length - start, hold + release)
      // A softer hammer strike has less high frequency energy. Keep the
      // recorded attack and resonance, damping the brightest overtones.
      const cutoff = 2200 + 11000 * velocity ** 2
      const response = 1 - Math.exp((-2 * Math.PI * cutoff) / rate)
      let sample = 0
      for (let i = 0; i < length; i++) {
        sample += response * (wave[i] - sample)
        const envelope = i < hold ? 1 : (1 - (i - hold) / release) ** 2
        mix[start + i] += velocity * sample * envelope
      }
    }
    await yieldUI()
  }
  let peak = 0.01
  for (let i = 0; i < mix.length; i++) peak = Math.max(peak, Math.abs(mix[i]))
  const gain = (0.9 * 32767) / peak
  const fade = total > cap ? rate * 0.5 : 0
  const pcm = new Int16Array(mix.length)
  for (let frame = 0; frame < mix.length; frame++) {
    pcm[frame] = gain * mix[frame] * (fade ? Math.min(1, (mix.length - frame) / fade) : 1)
  }
  return pcm
}

// Use PCM for interactive playback. Encoding a long piece to MP3 on the
// main thread would delay the first note after a click.
export async function practiceAudio(score: Score, maxSeconds = Infinity) {
  const samples = await mixPiano(score, maxSeconds)
  const header = new DataView(new ArrayBuffer(44))
  header.setUint32(0, 0x52494646) // RIFF
  header.setUint32(4, 36 + samples.byteLength, true)
  header.setUint32(8, 0x57415645) // WAVE
  header.setUint32(12, 0x666d7420) // fmt
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, rate, true)
  header.setUint32(28, rate * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  header.setUint32(36, 0x64617461) // data
  header.setUint32(40, samples.byteLength, true)
  return new Blob([header, samples], { type: 'audio/wav' })
}

export async function renderMp3(score: Score, maxSeconds = Infinity, bitrate = 128): Promise<Blob> {
  const samples = await mixPiano(score, maxSeconds)
  const encoder = new Mp3Encoder(1, rate, bitrate)
  const parts: BlobPart[] = []
  const chunk = 1152 * 12
  let checkpoint = performance.now()
  for (let start = 0; start < samples.length; start += chunk) {
    parts.push(new Uint8Array(encoder.encodeBuffer(samples.subarray(start, start + chunk))))
    if (performance.now() - checkpoint >= 36) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      checkpoint = performance.now()
    }
  }
  parts.push(new Uint8Array(encoder.flush()))
  return new Blob(parts, { type: 'audio/mpeg' })
}
