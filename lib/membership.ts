import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import type Stripe from 'stripe'
import { change, get, update, put } from './records'
import { namespace } from './storage'
import { monthlyLimit, monthlyCents, type Membership } from './transcription-price'

export const plansEnabled = () => /^price_[a-zA-Z0-9]+$/.test(process.env.STRIPE_MONTHLY_PRICE_ID ?? '')
const mode = () => (/^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY ?? '') ? 'live' : 'test')
const key = (owner: string) => 'membership#' + mode() + '#' + namespace(owner)
const customerKey = () => 'plan-customer#' + mode()
type Billing = {
  customer?: string
  nonce?: string
  checkout?: string
  subscribed?: boolean
  active?: boolean
  cycle?: string
  end?: number
  canceling?: boolean
  revision?: number
}
export type Slot = {
  id: string
  piece: string
  cycle: string
  until: number
  saved?: boolean
  review?: string
}
const slots = (owner: string) => key(owner) + '#slots'
const billing = async (owner: string) => (await get<Billing>(key(owner)))?.data ?? {}
const edit = <T>(owner: string, fn: (data: Billing) => T) => update<Billing, T>(key(owner), () => ({}), fn)
const occupied = (slot: Slot) => slot.saved || slot.until > Date.now()
const active = (b: Billing) => !!b.active && !!b.cycle && !!b.end && b.end > Date.now()
const customerId = (value: string | { id: string } | null) => (typeof value === 'string' ? value : value?.id)

function validPrice(price: Stripe.Price) {
  return (
    price.id === process.env.STRIPE_MONTHLY_PRICE_ID &&
    price.livemode === (mode() === 'live') &&
    price.currency === 'usd' &&
    price.unit_amount === monthlyCents &&
    price.recurring?.interval === 'month' &&
    price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed'
  )
}

// Read current Stripe state on billable actions and signed events. Replayed events
// never reset the allowance. The subscription item anchors the actual billing month.
async function sync(stripe: Stripe, owner: string): Promise<Billing> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const before = await billing(owner)
    if (!before.customer) return before
    const result = await stripe.subscriptions.list({
      customer: before.customer,
      status: 'all',
      limit: 100,
      expand: ['data.latest_invoice'],
    })
    const sub = result.data.find(
      (s) =>
        customerId(s.customer) === before.customer &&
        s.livemode === (mode() === 'live') &&
        !['canceled', 'incomplete_expired'].includes(s.status) &&
        s.items.data.some((i) => i.price.id === process.env.STRIPE_MONTHLY_PRICE_ID),
    )
    const item = sub?.items.data[0]
    const invoice = sub?.latest_invoice
    const paid =
      sub?.status === 'active' &&
      sub.items.data.length === 1 &&
      item?.quantity === 1 &&
      validPrice(item.price) &&
      invoice &&
      typeof invoice === 'object' &&
      invoice.status === 'paid' &&
      invoice.amount_paid >= monthlyCents &&
      invoice.currency === 'usd'
    const saved = await edit(owner, (data) => {
      if (data.revision !== before.revision || data.customer !== before.customer) return
      const previous = { ...data }
      data.subscribed = !!sub
      data.active = !!paid
      data.canceling = !!sub?.cancel_at_period_end || !!sub?.cancel_at
      if (paid && sub && item) {
        data.cycle = sub.id + '/' + item.current_period_start
        data.end = item.current_period_end * 1000
      }
      if (sub) {
        delete data.checkout
        delete data.nonce
      }
      if (!isDeepStrictEqual(previous, data)) data.revision = (data.revision ?? 0) + 1
      return data
    })
    if (saved) return saved
  }
  throw new Error('Subscription changed during refresh')
}

export async function membership(stripe: Stripe, owner: string): Promise<Membership> {
  const data = await sync(stripe, owner)
  const used = active(data) ? await countSlots(owner, data.cycle!) : 0
  return {
    subscribed: !!data.subscribed,
    active: active(data),
    remaining: active(data) ? Math.max(0, monthlyLimit - used) : 0,
    resets: active(data) ? data.end : undefined,
    canceling: data.canceling,
  }
}

async function countSlots(owner: string, cycle: string) {
  return change<Slot, number>(
    slots(owner),
    (rows) => [...rows.values()].filter((s) => s.cycle === cycle && occupied(s)).length,
  )
}
export async function planRecording(owner: string, piece: string) {
  if (!plansEnabled()) return
  return change<Slot, Slot | undefined>(slots(owner), (rows) =>
    [...rows.values()].find((s) => s.piece === piece && occupied(s)),
  )
}
export async function reserveRecording(stripe: Stripe, owner: string, piece: string) {
  const data = await sync(stripe, owner)
  if (!active(data)) return
  return change<Slot, Slot | undefined>(slots(owner), (rows) => {
    for (const [id, s] of rows) {
      if (!occupied(s)) rows.delete(id)
      else if (s.piece === piece) return s
    }
    if ([...rows.values()].filter((s) => s.cycle === data.cycle).length >= monthlyLimit) return
    const slot = { id: randomUUID(), piece, cycle: data.cycle!, until: Date.now() + 30 * 60 * 1000 }
    rows.set(slot.id, slot)
    return slot
  })
}
// Keep the used slot for the billing period even if its score is deleted.
export async function forgetPlanScore(owner: string, id: string) {
  await change<Slot, void>(slots(owner), (rows) => {
    const slot = rows.get(id)
    if (slot?.saved) slot.piece = ''
  })
}
export async function finishPlanScore(owner: string, id: string) {
  if (!plansEnabled()) return
  await change<Slot, void>(slots(owner), (rows) => {
    const slot = rows.get(id)
    if (slot && !slot.saved) {
      slot.saved = true
      slot.until = Date.now() + 30 * 60 * 1000
    }
  })
}
export async function planAccess(
  owner: string,
  id: string,
  action: 'model' | 'save' | 'prepare' | 'submit',
  job?: string,
) {
  if (!plansEnabled()) return false
  return change<Slot, boolean>(slots(owner), (rows) => {
    const slot = rows.get(id)
    if (!slot?.piece || !occupied(slot)) return false
    if (action === 'model') return !slot.saved
    if (action === 'save') {
      if (!slot.saved) slot.until = Date.now() + 30 * 60 * 1000
      return true
    }
    if (!slot.saved || slot.until <= Date.now() || slot.review) return false
    if (action === 'submit') {
      if (!job) return false
      slot.review = job
    }
    return true
  })
}
export async function syncPlanEvent(stripe: Stripe, event: Stripe.Event) {
  if (
    !plansEnabled() ||
    event.livemode !== (mode() === 'live') ||
    !/^(customer\.subscription\.|invoice\.|checkout\.session\.)/.test(event.type)
  )
    return
  const obj = event.data.object
  if (!('customer' in obj)) return
  const id = customerId(obj.customer as string | { id: string } | null)
  if (!id) return
  const owner = (await get<string>(customerKey(), id))?.data
  if (owner && (await billing(owner)).customer === id) await sync(stripe, owner)
}

export async function planCheckout(
  stripe: Stripe,
  owner: string,
  origin: string,
  portal: boolean,
): Promise<string> {
  const current = await sync(stripe, owner)
  if (portal || current.subscribed) {
    if (!current.customer) throw new Error('Missing customer')
    return (
      await stripe.billingPortal.sessions.create({
        customer: current.customer,
        return_url: origin + '/pricing',
      })
    ).url
  }
  const price = await stripe.prices.retrieve(process.env.STRIPE_MONTHLY_PRICE_ID!)
  if (!price.active || !validPrice(price)) throw new Error('Check plan price')
  if (!current.customer) {
    const customer = await stripe.customers.create({}, { idempotencyKey: 'maipiano-plan-' + owner })
    await update<Billing, void>(
      key(owner),
      () => ({}),
      (data) => {
        data.customer ??= customer.id
      },
      (_, data) => [put(customerKey(), data.customer!, owner)],
    )
  }
  for (let n = 0; n < 3; n++) {
    const intent = await edit(owner, (data) => {
      if (data.subscribed || !data.customer) throw new Error('Already subscribed')
      data.nonce ??= randomUUID()
      return { customer: data.customer, nonce: data.nonce, checkout: data.checkout }
    })
    const session = intent.checkout
      ? await stripe.checkout.sessions.retrieve(intent.checkout)
      : await stripe.checkout.sessions.create(
          {
            mode: 'subscription',
            customer: intent.customer,
            client_reference_id: owner,
            integration_identifier: 'maipiano_monthly_jlafpqrs',
            line_items: [{ price: price.id, quantity: 1 }],
            success_url: origin + '/pricing?subscribed=1',
            cancel_url: origin + '/pricing',
          },
          { idempotencyKey: 'plan-' + intent.nonce },
        )
    if (
      session.mode !== 'subscription' ||
      customerId(session.customer) !== intent.customer ||
      session.livemode !== (mode() === 'live') ||
      session.client_reference_id !== owner
    )
      throw new Error('Wrong checkout')
    await edit(owner, (data) => {
      if (data.nonce !== intent.nonce) return
      if (session.status === 'expired') {
        delete data.nonce
        delete data.checkout
      } else data.checkout = session.id
    })
    if (session.status === 'expired') continue
    if (session.status === 'open' && session.url) return session.url
    return origin + '/pricing?subscribed=1'
  }
  throw new Error('Checkout unavailable')
}
