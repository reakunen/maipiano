import { accountsEnabled, failure, json, sameSite, sessionCookie, sessionLifetime } from '@/lib/account'
import { firebaseConfig } from '@/lib/firebase-config'
import { verifyIdentity } from '@/lib/firebase-server'
import { identityId, register } from '@/lib/identity'
import { z } from 'zod'

const credentials = z.object({
  idToken: z.string().min(1).max(12000),
  refreshToken: z.string().min(1).max(3000),
})
export async function POST(request: Request) {
  const config = firebaseConfig()
  if (!config || !accountsEnabled()) return failure('Sign-in has not been configured.', 503)
  if (!sameSite(request)) return failure('Open the configured site to sign in.', 403)
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return failure('Expected JSON.', 415)
  if (Number(request.headers.get('content-length')) > 16384) return failure('Invalid token.', 400)
  const input = credentials.safeParse(await request.json().catch(() => null))
  if (!input.success) return failure('Invalid credentials.', 401)
  try {
    const verified = await verifyIdentity(config, input.data.idToken)
    if (!verified) return failure('Please verify your email and sign in again.', 401)
    const session = await sessionCookie()
    const until = Date.now() + sessionLifetime * 1000
    const id = identityId(config.projectId, verified.uid)
    const { device } = await register(id, verified.google, until, session.login?.device)
    session.login = {
      uid: verified.uid,
      project: config.projectId,
      authTime: verified.authTime,
      device,
      until,
      tokens: { ...input.data, expires: verified.expires },
    }
    await session.save()
    return json({ ok: true })
  } catch {
    return failure('Sign-in is temporarily unavailable.', 503)
  }
}
