export function youtubeUrl(value: string) {
  try {
    const url = new URL(value.trim())
    const host = url.hostname.replace(/^www\./, '')
    if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return url.toString()
  } catch {}
  return ''
}
