const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/

// All auth, cookie and checkout decisions use this trusted origin. Never
// construct a callback URL from a request Host or forwarding header.
export function siteOrigin() {
  const url = process.env.STORE_ORIGIN?.replace(/\/$/, '')
  if (!url) return null
  if (loopback.test(url)) {
    // A local .env value was copied into the hosted project. Do not offer
    // loopback sign-in, local AWS profiles or direct audio review there.
    if (process.env.VERCEL_ENV === 'production') return 'https://www.maipiano.com'
    if (process.env.VERCEL_ENV === 'preview') return null
    return url
  }
  return /^https:\/\/[\w.-]+(?::\d+)?$/.test(url) ? url : null
}
