import Stripe from 'stripe'
import type { Piece } from './catalog'
import { syncPlanEvent } from './membership'
import { changeOrders, type Order } from './orders'

function stripeId(value: string | { id: string } | null) {
  return typeof value === 'string' ? value : value?.id
}
export function validateSession(session: Stripe.Checkout.Session, order: Order) {
  if (
    session.mode !== 'payment' ||
    session.livemode !== order.live ||
    session.client_reference_id !== order.user_id ||
    session.metadata?.order !== order.id ||
    session.metadata?.piece !== order.piece ||
    session.metadata?.app !== 'mypiano' ||
    session.currency !== 'usd' ||
    session.amount_total !== order.cents ||
    (order.session_id && order.session_id !== session.id) ||
    (order.intent_id && order.intent_id !== stripeId(session.payment_intent))
  )
    throw new Error('Order mismatch')
}

export function payments(origin: string, stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)) {
  const live = /^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY!)
  async function settle(session: Stripe.Checkout.Session, user: string, event?: Stripe.Event) {
    if (!session.metadata?.order || session.client_reference_id !== user) throw new Error('Account mismatch')
    return changeOrders(user, live, (orders) => {
      const order = orders.find((o) => o.id === session.metadata!.order)
      if (!order) throw new Error('Order not found')
      validateSession(session, order)
      if (event && order.events.includes(event.id)) return order.status
      if (event) order.events.push(event.id)
      order.session_id = session.id
      const intent = stripeId(session.payment_intent)
      if (intent) order.intent_id = intent
      if (order.status !== 'pending') return order.status
      if (session.status === 'complete' && session.payment_status === 'paid' && intent) {
        order.status = 'paid'
        order.paid_at = new Date().toISOString()
      } else if (session.status === 'expired') order.status = 'expired'
      else if (event?.type === 'checkout.session.async_payment_failed') order.status = 'failed'
      return order.status
    })
  }
  async function checkout(
    userId: string,
    piece: Pick<Piece, 'id' | 'title' | 'price' | 'composer' | 'freePdf'>,
  ): Promise<string> {
    const recording = piece.id.startsWith('transcription-')
    const success = recording ? '/library?upload=paid' : '/?purchased=' + piece.id
    for (let attempt = 0; attempt < 3; attempt++) {
      const order = await changeOrders(userId, live, (orders) => {
        const found = orders.find(
          (o) => o.piece === piece.id && (o.status === 'pending' || o.status === 'paid'),
        )
        if (found) return found
        const next: Order = {
          id: crypto.randomUUID(),
          user_id: userId,
          piece: piece.id,
          live,
          cents: Math.round(piece.price * 100),
          status: 'pending',
          session_id: null,
          intent_id: null,
          created_at: new Date().toISOString(),
          name: piece.title,
          description:
            piece.composer + (piece.freePdf ? ' · MusicXML and piano MP3' : ' · Piano sheet music'),
          origin,
          events: [],
        }
        orders.push(next)
        return next
      })
      if (order.status === 'paid') return success
      const metadata = { app: 'mypiano', order: order.id, piece: order.piece, user: userId }
      const session = order.session_id
        ? await stripe.checkout.sessions.retrieve(order.session_id)
        : await stripe.checkout.sessions.create(
            {
              mode: 'payment',
              integration_identifier: recording ? 'maipiano_audio_pdrxmkva' : 'maipiano_catalog_cgtbhjxe',
              client_reference_id: userId,
              allowed_payment_method_types: ['card'],
              ui_mode: 'hosted_page',
              origin_context: 'web',
              line_items: [
                {
                  quantity: 1,
                  price_data: {
                    currency: 'usd',
                    unit_amount: order.cents,
                    product_data: { name: order.name, description: order.description },
                  },
                },
              ],
              metadata,
              payment_intent_data: { metadata },
              success_url: order.origin + '/api/checkout/return?session_id={CHECKOUT_SESSION_ID}',
              cancel_url:
                order.origin + (recording ? '/library?upload=canceled' : '/?canceled=' + order.piece),
            },
            { idempotencyKey: 'piano-' + order.id },
          )
      const status = await settle(session, userId)
      if (status === 'paid') return success
      if (status === 'expired') continue
      if (status === 'pending' && session.status === 'open' && session.url) return session.url
      throw new Error('Awaiting payment confirmation')
    }
    throw new Error('Checkout temporarily unavailable')
  }
  async function confirm(sessionId: string, userId: string) {
    const session = await stripe.checkout.sessions.retrieve(sessionId)
    if ((await settle(session, userId)) !== 'paid') throw new Error('Payment unconfirmed')
    return session.metadata!.piece
  }
  async function processEvent(event: Stripe.Event) {
    if (event.livemode !== live) return
    await syncPlanEvent(stripe, event)
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired': {
        const session = event.data.object
        if (session.metadata?.app === 'mypiano' && session.client_reference_id)
          await settle(session, session.client_reference_id, event)
        break
      }
      case 'charge.refunded': {
        const charge = event.data.object
        if (!charge.refunded || charge.metadata?.app !== 'mypiano') break
        const user = charge.metadata.user
        const intent = stripeId(charge.payment_intent)
        await changeOrders(user, live, (orders) => {
          const order = orders.find((o) => o.id === charge.metadata.order)
          if (
            !order ||
            !intent ||
            (order.intent_id && order.intent_id !== intent) ||
            charge.currency !== 'usd' ||
            charge.amount_refunded !== order.cents ||
            charge.metadata.piece !== order.piece
          )
            throw new Error('Invalid refund')
          if (order.events.includes(event.id)) return
          order.events.push(event.id)
          order.status = 'refunded'
          order.intent_id = intent
        })
        break
      }
    }
  }
  return {
    checkout,
    confirm,
    processEvent,
    verify: (text: string, signature: string) =>
      stripe.webhooks.constructEvent(text, signature, process.env.STRIPE_WEBHOOK_SECRET!),
  }
}
