import { getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import type { WebConfig } from './firebase-config'

export type Tokens = { idToken: string; refreshToken: string; expires: number }
type Profile = {
  localId: string
  email: string
  emailVerified: boolean
  validSince?: string
  disabled?: boolean
  providerUserInfo?: { providerId: string; rawId?: string }[]
}

// Use end-user credentials for account lookups. No downloaded service account key is required.
async function firebaseRequest<T>(
  config: WebConfig,
  host: string,
  path: string,
  body: Record<string, string>,
) {
  const base = config.emulator ? 'http://' + config.emulator + '/' : 'https://'
  const result = await fetch(base + host + '/v1/' + path + '?key=' + encodeURIComponent(config.apiKey), {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { 'content-type': path === 'token' ? 'application/x-www-form-urlencoded' : 'application/json' },
    body: path === 'token' ? new URLSearchParams(body) : JSON.stringify(body),
  })
  if (!result.ok) {
    if (result.status === 400 || result.status === 401) return null
    throw new Error('Firebase is temporarily unavailable')
  }
  return (await result.json()) as T
}
export async function verifyIdentity(config: WebConfig, idToken: string) {
  const app =
    getApps().find((a) => a.name === config.projectId) ??
    initializeApp({ projectId: config.projectId }, config.projectId)
  const claims = await getAuth(app)
    .verifyIdToken(idToken)
    .catch(() => null)
  const now = Math.floor(Date.now() / 1000)
  if (
    !claims?.email ||
    claims.email_verified !== true ||
    !Number.isInteger(claims.auth_time) ||
    claims.auth_time < now - 300 ||
    claims.auth_time > now + 60 ||
    claims.firebase?.tenant
  )
    return null
  const provider = claims.firebase?.sign_in_provider
  if (provider !== 'google.com' && provider !== 'password') return null
  const profile = await lookup(config, idToken, claims.uid, claims.auth_time)
  if (
    !profile ||
    profile.email !== claims.email ||
    !profile.providerUserInfo?.some((p) => p.providerId === provider)
  )
    return null
  const google = claims.firebase.identities?.['google.com']?.[0]
  const currentGoogle = profile.providerUserInfo.find((p) => p.providerId === 'google.com')
  if (
    provider === 'google.com' &&
    (typeof google !== 'string' || !google || (currentGoogle?.rawId && currentGoogle.rawId !== google))
  )
    return null
  return {
    uid: claims.uid,
    email: claims.email,
    provider,
    google: provider === 'google.com' ? google : undefined,
    authTime: claims.auth_time,
    expires: claims.exp,
  }
}
export async function lookup(config: WebConfig, idToken: string, uid: string, authTime: number) {
  const data = await firebaseRequest<{ users: Profile[] }>(
    config,
    'identitytoolkit.googleapis.com',
    'accounts:lookup',
    { idToken },
  )
  const user = data?.users?.[0]
  if (
    !user ||
    user.localId !== uid ||
    user.disabled ||
    !user.emailVerified ||
    !user.email ||
    Number(user.validSince ?? 0) > authTime
  )
    return null
  return user
}
export async function renew(config: WebConfig, refreshToken: string, uid: string) {
  const data = await firebaseRequest<{
    id_token: string
    refresh_token: string
    user_id: string
    expires_in: string
  }>(config, 'securetoken.googleapis.com', 'token', {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  })
  if (!data?.id_token || !data.refresh_token || data.user_id !== uid) return null
  return {
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expires: Math.floor(Date.now() / 1000) + Number(data.expires_in),
  }
}
