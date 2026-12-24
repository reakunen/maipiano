import { getIronSession } from 'iron-session'
import { firebaseConfig } from './firebase-config'
import { storageReady } from './storage'
import { lookup, renew, type Tokens } from './firebase-server'
import { identity, identityId } from './identity'
import { cookies } from 'next/headers'

export const privateHeaders = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
}
export const json = (data: unknown, status = 200) => Response.json(data, { status, headers: privateHeaders })
export const failure = (error: string, status: number) => json({ error }, status)
export const redirect = (url: string) =>
  new Response(null, {
    status: 303,
    headers: { ...privateHeaders, Location: url, 'Referrer-Policy': 'no-referrer' },
  })
export function siteOrigin() {
  const url = process.env.STORE_ORIGIN?.replace(/\/$/, '')
  return url && /^(?:https:\/\/[\w.-]+|http:\/\/(?:localhost|127\.0\.0\.1))(?::\d+)?$/.test(url) ? url : null
}
export function sameSite(req: Request) {
  return (
    !!siteOrigin() &&
    req.headers.get('origin') === siteOrigin() &&
    req.headers.get('sec-fetch-site') !== 'cross-site'
  )
}
export const accountsEnabled = () =>
  !!(storageReady() && siteOrigin() && firebaseConfig() && (process.env.SESSION_SECRET?.length ?? 0) >= 32)

export const sessionLifetime = 7 * 86400
type Session = {
  login?: { device: string; uid: string; project: string; authTime: number; until: number; tokens: Tokens }
}
export async function sessionCookie() {
  return getIronSession<Session>(await cookies(), {
    password: process.env.SESSION_SECRET!,
    cookieName: 'maipiano_session',
    // Long provider profiles can push a sealed pair of Firebase tokens above 4 KiB.
    chunk: true,
    ttl: sessionLifetime,
    cookieOptions: { httpOnly: true, secure: siteOrigin()!.startsWith('https:'), sameSite: 'lax', path: '/' },
  })
}
export async function account() {
  const config = firebaseConfig()
  if (!config || !accountsEnabled()) return null
  const session = await sessionCookie()
  const login = session.login
  if (!login || login.project !== config.projectId || login.until <= Date.now()) return null
  const id = identityId(login.project, login.uid)
  const member = await identity(id, login.device)
  if (!member) return null
  const expired = login.tokens.expires < Date.now() / 1000 + 120
  if (expired) {
    const next = await renew(config, login.tokens.refreshToken, login.uid)
    if (!next) return null
    login.tokens = next
  }
  const profile = await lookup(config, login.tokens.idToken, login.uid, login.authTime)
  if (!profile) return null
  if (expired) await session.save()
  const providers = profile.providerUserInfo?.map((p) => p.providerId) ?? []
  return {
    identity: id,
    device: login.device,
    user: {
      id: member.owner,
      email: profile.email,
      name: member.name,
      password: providers.includes('password'),
      google: providers.includes('google.com'),
    },
  }
}
