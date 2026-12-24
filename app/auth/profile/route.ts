import { account, failure, json, sameSite } from '@/lib/account'
import { manage } from '@/lib/identity'
import { z } from 'zod'
const profile = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  owner: z.string(),
})
export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return failure('Expected JSON.', 415)
  const data = profile.safeParse(await request.json().catch(() => null))
  if (!data.success) return failure('Choose a name of up to 60 characters.', 400)
  try {
    const session = await account()
    if (
      !session ||
      data.data.owner !== session.user.id ||
      !(await manage(session.identity, session.device, 'name', data.data.name))
    )
      return failure('Please sign in again.', 401)
    return json({ ok: true })
  } catch {
    return failure('Could not update your name.', 503)
  }
}
