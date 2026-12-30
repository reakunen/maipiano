import type { Trim } from './transcribe'

export type YouTubeVideo = { id: string; start: number; end?: number }

export const recordingExtensions: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
}

function timestamp(value: string | null) {
  if (!value) return
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i.exec(value)
  if (!match) return
  const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0)
  if (Number.isSafeInteger(seconds)) return seconds
}

// Only pass the video ID and clip times to the player. Never embed arbitrary URLs.
export function youtubeVideo(text: string): YouTubeVideo | undefined {
  const input = text.trim()
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input)
  } catch {
    return
  }
  if (url.username || url.password || url.port) return
  const path = url.pathname.replace(/\/$/, '')
  let id
  if (['youtu.be', 'www.youtu.be'].includes(url.hostname)) {
    id = path.slice(1)
  } else if (
    ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)
  ) {
    id = path === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|embed|live)\/([^/]+)$/.exec(path)?.[1]
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return
  const start =
    timestamp(
      url.searchParams.get('t') ??
        url.searchParams.get('start') ??
        new URLSearchParams(url.hash.slice(1)).get('t'),
    ) ?? 0
  return { id, start, end: timestamp(url.searchParams.get('end')) }
}

export const maxClipSeconds = 300

export function initialClip(video: YouTubeVideo, duration: number, limit = maxClipSeconds): Trim {
  if (!video.start && !video.end && duration <= limit) return { start: 0, end: duration }
  const start = video.start < duration ? video.start : 0
  const end = video.end && video.end > start ? video.end : start + 30
  return { start, end: Math.min(duration, end, start + limit) }
}
