import Stripe from 'stripe'
import { account, failure, json, sameSite, siteOrigin } from '@/lib/account'
import { plansEnabled, membership, planCheckout } from '@/lib/membership'
import { storeMode } from '@/lib/store'

async function handle(request: Request, checkout: boolean) {
  if (checkout && !sameSite(request)) return failure('Invalid origin.', 403)
  if (!plansEnabled() || storeMode() !== 'stripe') return failure('Monthly plans are unavailable.', 503)
  try {
    const user = (await account())?.user
    if (!user || request.headers.get('x-piano-user') !== user.id) return failure('Please sign in again.', 401)
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
    if (!checkout) return json(await membership(stripe, user.id))
    const action = new URL(request.url).searchParams.get('action')
    if (action !== 'subscribe' && action !== 'manage') return failure('Select a plan.', 400)
    return json({ url: await planCheckout(stripe, user.id, siteOrigin()!, action === 'manage') })
  } catch {
    return failure('Could not verify your subscription. Please try again.', 503)
  }
}
export const GET = (request: Request) => handle(request, false)
export const POST = (request: Request) => handle(request, true)
