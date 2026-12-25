import type { Score } from './score'

export const meters = ['2/4', '3/4', '4/4', '3/8', '6/8', '9/8', '12/8'] as const
export type Notation = {
  meter: (typeof meters)[number]
  fifths: number
  pulse: 'half' | 'same' | 'double'
}

export const sampleRate = 22050
export const maxAudioBytes = Math.ceil(300.1 * sampleRate) * 2

// Make a signed 16-bit little-endian copy before the worker takes the samples.
export function encodePCM(mono: Float32Array) {
  const data = new DataView(new ArrayBuffer(mono.length * 2))
  for (let i = 0; i < mono.length; i++) {
    const sample = Math.max(-32768, Math.min(32767, Math.round(mono[i] * 32768)))
    data.setInt16(i * 2, sample, true)
  }
  return data.buffer
}

// Count beats differently without changing any sounding pitch, onset or length.
export function applyNotation(score: Score, bpm: number, meter: string, fifths = score.fifths): Score {
  const [beats, denominator] = meter.split('/').map(Number)
  const scale = bpm / score.bpm
  return {
    ...score,
    bpm,
    beats,
    denominator: denominator === 8 ? 8 : 4,
    fifths,
    notes:
      scale === 1
        ? score.notes
        : score.notes.map((n) => ({
            ...n,
            start: n.start * scale,
            duration: n.duration * scale,
          })),
  }
}

export async function reviewRecording(
  score: Score,
  pcm: ArrayBuffer,
  owner: string,
  id: string,
  signal: AbortSignal,
) {
  const response = await fetch('/api/notation', {
    method: 'POST',
    headers: {
      'Content-Type': 'audio/pcm',
      'X-Piano-User': owner,
      'X-Piano-Score': id,
      'X-Piano-Tempo': String(score.bpm),
      'X-Piano-Fifths': String(score.fifths ?? 0),
    },
    body: pcm,
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  })
  if (!response.ok) throw new Error('Audio review unavailable')
  return reviewedScore(score, await response.json())
}

export function reviewedScore(score: Score, { meter, pulse, fifths }: Notation) {
  const factor = pulse === 'half' ? 0.5 : pulse === 'double' ? 2 : 1
  return applyNotation(score, score.bpm * factor, meter, fifths)
}

// The score must be saved before an authenticated user can request review.
// Only the two small metadata requests pass through Next.js.
export async function queueRecording(id: string, owner: string, pcm: ArrayBuffer) {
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
