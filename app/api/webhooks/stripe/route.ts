import { webhooksEnabled } from '@/lib/store'
import { payments } from '@/lib/payments'
import { failure, json, siteOrigin } from '@/lib/account'
export async function POST(request: Request) {
  const signature = request.headers.get('stripe-signature')
  if (!signature) return failure('Missing signature.', 400)
  if (!webhooksEnabled()) return failure('Payments not configured.', 503)
  const gateway = payments(siteOrigin()!)
  let event
  try {
    event = gateway.verify(await request.text(), signature)
  } catch {
    return failure('Invalid signature.', 400)
  }
  try {
    await gateway.processEvent(event)
    return json({ received: true })
  } catch {
    return failure('Please retry fulfillment.', 500)
  }
}
