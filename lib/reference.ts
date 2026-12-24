// A reference is a user bookmark. Never fetch it or send it to the model.
export function referenceURL(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2048)
      return ''
    if (
      /^(?:(?:www|m|music)\.)?youtube\.com$/.test(url.hostname) ||
      /^(?:www\.)?youtu\.be$/.test(url.hostname) ||
      /^(?:(?:www|open)\.)?spotify\.com$/.test(url.hostname) ||
      url.hostname === 'spotify.link'
    )
      return url.href
  } catch {}
  return ''
}
