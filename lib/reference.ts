// A reference is a user bookmark. Never fetch it or send it to the model.
export function referenceURL(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2048)
      return ''
    if (/^(?:(?:www|open)\.)?spotify\.com$/.test(url.hostname) || url.hostname === 'spotify.link')
      return url.href
  } catch {}
  return ''
}

export function savedReference(value?: string) {
  const cleaned = value ? referenceURL(value) : ''
  return cleaned || undefined
}

function retiredBookmark(value: string) {
  try {
    const host = new URL(value).hostname
    return /(^|\.)youtube\.com$/.test(host) || host === 'youtu.be' || host === 'www.youtu.be'
  } catch {
    return false
  }
}

export function acceptedReference(value?: string) {
  if (!value) return { ok: true as const, reference: undefined }
  const reference = savedReference(value)
  if (reference) return { ok: true as const, reference }
  if (retiredBookmark(value)) return { ok: true as const, reference: undefined }
  return { ok: false as const }
}
