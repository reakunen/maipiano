import { accountsEnabled, failure, json, sameSite, sessionCookie } from '@/lib/account'
import { identityId, manage } from '@/lib/identity'
export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (accountsEnabled()) {
    const session = await sessionCookie()
    const login = session.login
    const all = new URL(request.url).searchParams.get('all') === '1'
    try {
      if (login) await manage(identityId(login.project, login.uid), login.device, all ? 'all' : 'logout')
    } catch {
      if (all) return failure('Could not sign out other devices.', 503)
    }
    session.destroy()
  }
  return json({ ok: true })
}
