import type { Score } from './score'

export const specialists = ['piano', 'isolate', 'arrange', 'cover'] as const
export type Specialist = (typeof specialists)[number]
export type Seed = Pick<Score, 'title' | 'composer' | 'recordingType' | 'style' | 'level' | 'adaptive' | 'layout'>
export type Processing = { specialist?: Specialist; gpt: boolean; channels: 1 | 2 }
export type ReviewAudio = Processing & { pcm: ArrayBuffer }
export const maxStereoBytes = Math.ceil(300.1 * 44100) * 4

export const meters = ['2/4', '3/4', '4/4', '3/8', '6/8', '9/8', '12/8'] as const
export const sampleRate = 22050
export const maxAudioBytes = Math.ceil(300.1 * sampleRate) * 2

// A check-back estimate, not a timeout. The private model runs up to three
// 28-second sections together. Allow for cold start and optional passage review.
export function reviewMinutes(seconds: number, specialist?: Specialist, gpt = false) {
  if (!specialist) return Math.max(1, Math.ceil(seconds / 45))
  const batches = Math.ceil(seconds / (28 * 3))
  return 1 + batches * (specialist === 'piano' ? 1 : 2) + (gpt ? 1 : 0)
}

// Make a signed 16-bit little-endian copy before the worker takes the samples.
export function encodePCM(mono: Float32Array) {
  const data = new DataView(new ArrayBuffer(mono.length * 2))
  for (let i = 0; i < mono.length; i++) {
    const sample = Math.max(-32768, Math.min(32767, Math.round(mono[i] * 32768)))
    data.setInt16(i * 2, sample, true)
  }
  return data.buffer
}

// A specialist needs stereo evidence. Encode just the trimmed part at 44.1 kHz.
export async function specialistAudio(file: File, trim?: { start: number; end: number }) {
  const decoded = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await file.arrayBuffer())
  const start = trim ? Math.round(trim.start * 44100) : 0
  const end = trim ? Math.min(decoded.length, Math.round(trim.end * 44100)) : decoded.length
  const channels = decoded.numberOfChannels === 1 ? (1 as const) : (2 as const)
  if (start < 0 || start >= end || end - start > 300.1 * 44100) throw new Error('Invalid audio selection')
  const values = new Float32Array((end - start) * channels)
  for (let c = 0; c < channels; c++) {
    const source = decoded.getChannelData(c)
    for (let i = start; i < end; i++) values[(i - start) * channels + c] = source[i]
  }
  return { pcm: encodePCM(values), channels }
}

// Only the two small metadata requests pass through Next.js.
export async function queueRecording(id: string, owner: string, audio: ReviewAudio, seed?: Seed) {
  const { pcm, ...processing } = audio
  const submit = async (body: object) => {
    const response = await fetch('/api/notation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Piano-User': owner },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    })
    if (!response.ok) throw new Error('Could not submit audio review')
    return response.json()
  }
  const { job, url } = await submit({
    action: 'prepare',
    mode: 'hybrid',
    ...(seed || processing.specialist ? { processing, seed } : {}),
    id,
    size: pcm.byteLength,
  })
  const upload = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'audio/pcm', 'If-None-Match': '*' },
    body: pcm,
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(120000),
  })
  if (!upload.ok) throw new Error('Could not upload audio for review')
  await submit({ action: 'submit', job })
}
