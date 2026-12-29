import { sampleRate } from './notation'
import { pianoReduction } from './recording-type'
import type { PlayingLevel, Score, RecordingType } from './score'

type Recognition = Pick<Score, 'bpm' | 'notes' | 'fifths'> & { beats?: number }
export type SampleSettings = Pick<Score, 'bpm' | 'beats' | 'denominator' | 'composer' | 'fifths'> & {
  pickupOffset: number
}
export type DetectionInput = { mono: Float32Array; order: string; sample?: SampleSettings }
export type DetectionMessage = { progress: number } | { error: string } | Recognition

const durationLimit = 'Choose a recording up to 5 minutes long.'

// Check the duration before allocating the uncompressed audio when the browser
// can read the metadata. Some variable bitrate files have no duration here.
async function checkLength(file: File) {
  const audio = document.createElement('audio')
  const source = URL.createObjectURL(file)
  try {
    await new Promise<void>((resolve) => {
      // Some mobile browsers defer preloading even with a local source.
      const timeout = setTimeout(resolve, 4000)
      const done = () => {
        clearTimeout(timeout)
        resolve()
      }
      audio.onloadedmetadata = done
      audio.onerror = done
      audio.preload = 'metadata'
      audio.src = source
    })
    if (Number.isFinite(audio.duration) && audio.duration > 300.1) {
      throw new Error(durationLimit)
    }
  } finally {
    URL.revokeObjectURL(source)
  }
}

export async function prepareAudio(file: File, signal?: AbortSignal) {
  if (!file.size || !/\.(mp3|wav|m4a)$/i.test(file.name)) {
    throw new Error('Choose a non-empty MP3, WAV or M4A recording.')
  }
  if (file.size > 30 * 1024 * 1024) throw new Error('Choose a file up to 30 MB.')
  if (!globalThis.crypto?.subtle) throw new Error('Open MaiPiano over HTTPS to verify your recording.')
  await checkLength(file)
  signal?.throwIfAborted()
  const bytes = await file.arrayBuffer()
  // Web Audio detaches the input buffer. Hash the exact file before decoding it.
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const digest = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  signal?.throwIfAborted()
  // decodeAudioData resamples to the context rate without starting playback.
  const context = new OfflineAudioContext(1, 1, sampleRate)
  const audio = await context.decodeAudioData(bytes).catch(() => {
    throw new Error('This recording could not be decoded. Try an MP3 or WAV file.')
  })
  if (audio.duration > 300.1) throw new Error(durationLimit)
  signal?.throwIfAborted()
  return { mono: monoSamples(audio), digest, duration: audio.duration }
}

export type PreparedAudio = Awaited<ReturnType<typeof prepareAudio>>
export type Trim = { start: number; end: number }

// Use the same time base as Web Audio. Keep the purchase tied to the original file.
export function selectedSamples<T extends ArrayBufferLike>(mono: Float32Array<T>, trim?: Trim) {
  if (!trim) return mono
  const start = Math.round(trim.start * sampleRate)
  const end = Math.round(trim.end * sampleRate)
  if (!(start >= 0 && end <= mono.length && end > start)) {
    throw new Error('Choose a valid section of the recording.')
  }
  const clip = mono.subarray(start, end)
  if (!clip.some((value) => Math.abs(value) >= 0.0001)) {
    throw new Error('This selection is silent. Move the handles to include some music.')
  }
  return clip
}

export function monoSamples(audio: Pick<AudioBuffer, 'length' | 'numberOfChannels' | 'getChannelData'>) {
  const mono = new Float32Array(audio.length)
  let strongest = 0
  let strongestPower = 0
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel)
    let power = 0
    for (let i = 0; i < samples.length; i++) {
      mono[i] += samples[i] / audio.numberOfChannels
      power += samples[i] * samples[i]
    }
    if (power > strongestPower) {
      strongestPower = power
      strongest = channel
    }
  }
  // Opposite microphone polarity can cancel a whole recording in mono.
  // Use the strongest channel if mixing loses more than 20 dB of signal.
  if (audio.numberOfChannels > 1) {
    let mixedPower = 0
    for (const sample of mono) mixedPower += sample * sample
    if (mixedPower < strongestPower * 0.01) mono.set(audio.getChannelData(strongest))
  }
  let peak = 0
  for (let i = 0; i < mono.length; i++) peak = Math.max(peak, Math.abs(mono[i]))
  if (!Number.isFinite(peak) || peak < 0.0001) {
    throw new Error('This file sounds silent. Choose a recording with audible notes.')
  }
  return mono
}

/** The worker downloads the model for this purchase. Audio stays in the browser. */
export async function transcribe(
  filename: string,
  samples: Float32Array,
  order: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  options?: {
    capture?: (mono: Float32Array) => void
    sample?: SampleSettings
    level?: PlayingLevel
    recordingType?: RecordingType
  },
): Promise<Score> {
  signal?.throwIfAborted()
  onProgress(0.01)
  // Transfer only the selection. The waveform and retries still need the original buffer.
  const mono = samples.slice()
  options?.capture?.(mono)
  onProgress(0.07)
  signal?.throwIfAborted()

  // A dedicated worker keeps the UI responsive, and releasing the worker
  // frees the model and all the tensors even if inference is cancelled.
  const worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url))
  let cancel: (() => void) | undefined
  try {
    const transcription = await new Promise<Recognition>((resolve, reject) => {
      cancel = () => reject(signal?.reason)
      signal?.addEventListener('abort', cancel, { once: true })
      worker.onerror = () =>
        reject(new Error('The transcriber could not start. Please reload and try again.'))
      worker.onmessage = ({ data }: MessageEvent<DetectionMessage>) => {
        if ('progress' in data) onProgress(data.progress)
        else if ('error' in data) reject(new Error(data.error))
        else resolve(data)
      }
      worker.postMessage({ mono, order, sample: options?.sample } satisfies DetectionInput, [mono.buffer])
    })
    onProgress(1)
    return {
      title:
        filename
          .replace(/\.[^.]+$/, '')
          .replace(/[_\u0000-\u001f]+/g, ' ')
          .trim()
          .slice(0, 100) || 'Untitled',
      composer: options?.sample?.composer ?? '',
      level: options?.level,
      pickup: options?.sample && options.sample.pickupOffset > 0,
      denominator: options?.sample?.denominator ?? 4,
      ...transcription,
      beats: options?.sample?.beats ?? transcription.beats ?? 4,
      recordingType: options?.recordingType,
      notes: options?.recordingType === 'mix' ? pianoReduction(transcription.notes) : transcription.notes,
      fifths: options?.sample?.fifths ?? transcription.fifths,
    }
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel)
    worker.terminate()
  }
}
