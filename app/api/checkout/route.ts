import { catalog } from '@/lib/catalog'
import { openStore } from '@/lib/store'
import { payments } from '@/lib/payments'
import { failure, json, sameSite, siteOrigin } from '@/lib/account'
export async function POST(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure('Send JSON.', 415)
  if (request.headers.get('sec-fetch-site') === 'cross-site') return failure('Invalid origin.', 403)
  const body = await request.json().catch(() => null)
  const piece = catalog.find((p) => p.id === body?.id)
  if (!piece?.price) return failure('No paid item selected.', 400)
  try {
    const store = await openStore()
    if (store.mode === 'disabled') return failure('Checkout unavailable.', 503)
    if (store.mode === 'demo') return json({ url: store.demo(piece.id) })
    if (!sameSite(request)) return failure('Open the configured MaiPiano site to check out.', 403)
    if (!store.user || body.userId !== store.user.id) return failure('Sign in again to check out.', 401)
    return json({ url: await payments(siteOrigin()!).checkout(store.user.id, piece) })
  } catch {
    return failure('Could not verify checkout. Refresh your library before trying again.', 503)
  }
}
