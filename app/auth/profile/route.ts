import { account, failure, json, sameSite } from '@/lib/account'
import { manage } from '@/lib/identity'
import { avatarIds } from '@/lib/avatars'
import { z } from 'zod'
const profile = z.union([
  z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
    owner: z.string(),
  }),
  z.strictObject({ owner: z.string(), avatar: z.enum(avatarIds) }),
])
export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return failure('Expected JSON.', 415)
  const data = profile.safeParse(await request.json().catch(() => null))
  if (!data.success) return failure('Choose a valid avatar or a name of up to 60 characters.', 400)
  const { owner, ...change } = data.data
  try {
    const session = await account()
    if (!session || owner !== session.user.id || !(await manage(session.identity, session.device, change)))
      return failure('Please sign in again.', 401)
    return json({ ok: true })
  } catch {
    return failure('Could not update your profile.', 503)
  }
}
