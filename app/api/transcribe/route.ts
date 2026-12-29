import Stripe from 'stripe'
import { forgetPlanScore, planRecording, plansEnabled, reserveRecording } from '@/lib/membership'
import { account, failure, json, sameSite, siteOrigin } from '@/lib/account'
import { payments } from '@/lib/payments'
import { storeMode } from '@/lib/store'
import { paidTranscription, transcriptionProduct } from '@/lib/transcription'
import { collection } from '@/lib/collection'

export async function POST(request: Request) {
  if (!sameSite(request)) return failure('Invalid origin.', 403)
  if (
    !request.headers.get('content-type')?.startsWith('application/json') ||
    Number(request.headers.get('content-length')) > 512
  )
    return failure('Expected a recording ID.', 400)
  try {
    const session = await account()
    const owner = session?.user.id
    if (!owner || request.headers.get('x-piano-user') !== owner)
      return failure('Please sign in again to transcribe.', 401)
    const body = await request.json().catch(() => null)
    if (typeof body?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(body.digest))
      return failure('Invalid recording ID.', 400)
    if (storeMode() !== 'stripe')
      return failure('Transcription checkout is unavailable. Please try again later.', 503)
    const order = await paidTranscription(owner, body.digest)
    if (order) {
      const item = await collection(owner).get(order.id)
      return json({ id: order.id, existing: !!item })
    }
    if (plansEnabled()) {
      const product = transcriptionProduct(owner, body.digest)
      const previous = await planRecording(owner, product.id)
      if (previous) {
        const existing = !!(await collection(owner).get(previous.id))
        if (existing || !previous.saved) return json({ id: previous.id, existing, monthly: true })
        await forgetPlanScore(owner, previous.id)
      }
      if (body.usePlan === true) {
        const slot = await reserveRecording(new Stripe(process.env.STRIPE_SECRET_KEY!), owner, product.id)
        if (!slot) return failure('No recordings remain on your plan. Refresh to check your allowance.', 409)
        return json({ id: slot.id, existing: false, monthly: true })
      }
    }
    if (body.usePlan === true) return failure('Monthly plans are unavailable.', 503)
    if (body.checkout !== true) return json({ paymentRequired: true })
    const url = await payments(siteOrigin()!).checkout(owner, transcriptionProduct(owner, body.digest))
    return json({ url })
  } catch {
    return failure('Could not verify payment. Try again with the same recording.', 503)
  }
}
