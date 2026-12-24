import { storageReady } from './storage'
import { purchased } from './orders'
import { cookies } from 'next/headers'
import { account, accountsEnabled, siteOrigin } from './account'
import { catalog } from './catalog'
export { failure as storeError, privateHeaders } from './account'

// A signed event may arrive even while customer sign-in is unavailable.
export function webhooksEnabled() {
  const key = process.env.STRIPE_SECRET_KEY
  const origin = siteOrigin()
  return !!(
    storageReady() &&
    key &&
    origin &&
    process.env.STRIPE_WEBHOOK_SECRET &&
    (/^[sr]k_test_/.test(key) || (/^[sr]k_live_/.test(key) && origin.startsWith('https:')))
  )
}

// Never fall back to a demo receipt in Stripe mode, including partial configurations.
export function storeMode() {
  if (process.env.STRIPE_SECRET_KEY) {
    return accountsEnabled() && webhooksEnabled() ? 'stripe' : 'disabled'
  }
  return process.env.STORE_DEMO === 'true' ||
    (process.env.NODE_ENV === 'development' && process.env.STORE_DEMO !== 'false')
    ? 'demo'
    : 'disabled'
}
export async function openStore() {
  const session = await account()
  const mode = storeMode()
  const jar = await cookies()
  const demoKey = (id: string) => 'piano_demo_' + (session?.user.id ?? 'guest') + '_' + id
  let owned: string[] = []
  if (mode === 'demo') {
    owned = catalog.filter((p) => jar.get(demoKey(p.id))?.value === 'demo').map((p) => p.id)
  } else if (
    session &&
    process.env.STRIPE_SECRET_KEY &&
    /^[sr]k_(live|test)_/.test(process.env.STRIPE_SECRET_KEY)
  ) {
    owned = await purchased(session.user.id, /^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY))
  }
  return {
    mode,
    owned,
    user: session?.user ?? null,
    authEnabled: accountsEnabled(),
    demo(id: string) {
      if (mode !== 'demo') throw new Error('Not a demo')
      jar.set(demoKey(id), 'demo', { maxAge: 86400 * 365, path: '/api', httpOnly: true, sameSite: 'lax' })
      return '/?purchased=' + id
    },
  }
}
