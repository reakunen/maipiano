import { Mp3Encoder } from '@breezystack/lamejs'

export type MP3Block = {
  channels: Float32Array[]
  offset: number
  length: number
  attack: number
  release: number
  rate: number
  bitrate: number
}
export type MP3Result = 'next' | Blob

// Each export owns one worker and one encoder, including its final partial frame.
let encoder: Mp3Encoder | undefined
const chunks: BlobPart[] = []
self.onmessage = ({ data }: MessageEvent<MP3Block>) => {
  const { channels, offset, length, attack, release, rate, bitrate } = data
  encoder ??= new Mp3Encoder(channels.length, rate, bitrate)
  const [left, right] = channels.map((samples) =>
    Int16Array.from(samples, (sample, i) => {
      const index = offset + i
      const remaining = length - 1 - index
      const gain = index < attack ? index / attack : remaining < release ? remaining / release : 1
      return Math.round(Math.max(-32768, Math.min(32767, sample * gain * 32768)))
    }),
  )
  chunks.push(new Uint8Array(encoder.encodeBuffer(left, right)))
  if (offset + left.length < length) return self.postMessage('next')
  chunks.push(new Uint8Array(encoder.flush()))
  self.postMessage(new Blob(chunks, { type: 'audio/mpeg' }))
}
