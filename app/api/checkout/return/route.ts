import { storeMode } from '@/lib/store'
import { payments } from '@/lib/payments'
import { account, siteOrigin, redirect, failure } from '@/lib/account'
export async function GET(request: Request) {
  const origin = siteOrigin()
  const id = new URL(request.url).searchParams.get('session_id')
  if (!origin || storeMode() !== 'stripe' || !id || !/^cs_(test|live)_[a-zA-Z0-9_]+$/.test(id))
    return failure('Invalid checkout.', 400)
  try {
    const session = await account()
    if (!session) return redirect(origin + '/?login=1#library')
    const piece = await payments(origin).confirm(id, session.user.id)
    return redirect(origin + '/?purchased=' + encodeURIComponent(piece))
  } catch {
    return redirect(origin + '/?payment_pending=1#library')
  }
}
