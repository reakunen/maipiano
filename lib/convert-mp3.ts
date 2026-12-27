import type { Trim } from './transcribe'

const rate = 44100
export const maxConverterMinutes = 10
// Allow a fraction of a second for codec padding at the duration boundary.
const maxSeconds = maxConverterMinutes * 60 + 0.1
const durationError = `Choose a file up to ${maxConverterMinutes} minutes long.`
export const formats = '.mp3,.wav,.m4a,.aac,.flac,.ogg,.mp4,.mov,.webm'
export const bitrates = [128, 192, 256, 320] as const
export type MP3Options = {
  bitrate: (typeof bitrates)[number]
  fadeIn: number
  fadeOut: number
}

// Scale overlapping ramps together so even a very short selection reaches full volume.
export function fadeTimes(duration: number, fadeIn: number, fadeOut: number) {
  const scale = fadeIn + fadeOut > duration ? duration / (fadeIn + fadeOut) : 1
  return { attack: fadeIn * scale, release: fadeOut * scale }
}

export function conversionError(file: File) {
  if (!file.size) return 'Choose a file containing audio.'
  if (file.size > 100 * 1024 * 1024) return 'Choose a file up to 100 MB.'
  if (!formats.split(',').some((ext) => file.name.toLowerCase().endsWith(ext)))
    return 'Choose a supported audio or video file.'
  return ''
}

export async function decodeForMP3(file: File, signal: AbortSignal) {
  const error = conversionError(file)
  if (error) throw new Error(error)
  const media = document.createElement('audio')
  const url = URL.createObjectURL(file)
  try {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3500)
      const done = () => {
        clearTimeout(timer)
        resolve()
      }
      media.onloadedmetadata = done
      media.onerror = done
      media.preload = 'metadata'
      media.src = url
    })
    if (Number.isFinite(media.duration) && media.duration > maxSeconds) throw new Error(durationError)
  } finally {
    media.removeAttribute('src')
    media.load()
    URL.revokeObjectURL(url)
  }
  signal.throwIfAborted()
  const context = new OfflineAudioContext(2, 1, rate)
  const source = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
    throw new Error('This browser could not read the audio track. Try a WAV or M4A file.')
  })
  signal.throwIfAborted()
  if (source.duration > maxSeconds) throw new Error(durationError)
  if (source.numberOfChannels > 2) throw new Error('Choose a mono or stereo track.')
  return source
}

export async function convertMP3(
  source: AudioBuffer,
  trim: Trim | undefined,
  options: MP3Options,
  progress: (value: number) => void,
  signal: AbortSignal,
) {
  const start = trim ? Math.round(trim.start * source.sampleRate) : 0
  const end = trim ? Math.round(trim.end * source.sampleRate) : source.length
  if (!(start >= 0 && start < end && end <= source.length))
    throw new Error('Choose a valid section of the recording.')
  const { Mp3Encoder } = await import('@breezystack/lamejs')
  signal.throwIfAborted()
  const channels = Array.from({ length: source.numberOfChannels }, (_, i) =>
    source.getChannelData(i).subarray(start, end),
  )
  const encoder = new Mp3Encoder(channels.length, rate, options.bitrate)
  const { attack, release } = fadeTimes(end - start, options.fadeIn * rate, options.fadeOut * rate)
  const chunks: BlobPart[] = []
  const block = 1152 * 12
  let last = performance.now()
  for (let offset = 0; offset < end - start; offset += block) {
    signal.throwIfAborted()
    const [left, right] = channels.map((samples) =>
      Int16Array.from(samples.subarray(offset, offset + block), (sample, i) => {
        const index = offset + i
        const remaining = samples.length - 1 - index
        const gain = index < attack ? index / attack : remaining < release ? remaining / release : 1
        return Math.round(Math.max(-32768, Math.min(32767, sample * gain * 32768)))
      }),
    )
    chunks.push(new Uint8Array(encoder.encodeBuffer(left, right)))
    if (performance.now() - last > 35) {
      progress(offset / (end - start))
      await new Promise((resolve) => setTimeout(resolve, 0))
      last = performance.now()
    }
  }
  signal.throwIfAborted()
  chunks.push(new Uint8Array(encoder.flush()))
  return new Blob(chunks, { type: 'audio/mpeg' })
}
