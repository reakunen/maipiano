import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { text } from 'node:stream/consumers'

export async function checkoutFixture(user, origin) {
  const sessions = new Map()
  const price = {
    id: 'price_monthly',
    active: true,
    livemode: false,
    currency: 'usd',
    unit_amount: 1499,
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  }
  const now = Math.floor(Date.now() / 1000)
  const plan = {
    id: 'sub_plan',
    customer: 'cus_plan',
    status: 'active',
    livemode: false,
    items: { data: [{ quantity: 1, price, current_period_start: now, current_period_end: now + 2592000 }] },
    latest_invoice: { status: 'paid', currency: 'usd', amount_paid: 1499 },
  }
  let subscribed = false
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:' + server.address().port)
    const send = (obj) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(obj))
    }
    if (url.pathname === '/v1/prices/price_monthly') return send(price)
    if (url.pathname === '/v1/customers') return send({ id: 'cus_plan' })
    if (url.pathname === '/v1/subscriptions') {
      assert.equal(url.searchParams.get('customer'), 'cus_plan')
      return send({ data: subscribed ? [plan] : [] })
    }
    if (url.pathname === '/checkout-plan') {
      res.setHeader('Content-Type', 'text/html')
      return res.end('<a href="/pay-plan">Subscribe in test mode</a>')
    }
    if (url.pathname === '/pay-plan') {
      subscribed = true
      res.writeHead(303, { Location: origin + '/pricing?subscribed=1' })
      return res.end()
    }
    if (url.pathname === '/v1/billing_portal/sessions') {
      const input = new URLSearchParams(await text(req))
      assert.equal(input.get('customer'), 'cus_plan')
      assert.equal(input.get('return_url'), origin + '/pricing')
      return send({ url: origin + '/pricing?portal=1' })
    }
    if (url.pathname === '/v1/checkout/sessions' && req.method === 'POST') {
      const input = new URLSearchParams(await text(req))
      if (input.get('mode') === 'subscription') {
        assert.equal(input.get('customer'), 'cus_plan')
        assert.equal(input.get('line_items[0][price]'), price.id)
        assert.equal(input.get('line_items[0][quantity]'), '1')
        assert.equal(input.get('success_url'), origin + '/pricing?subscribed=1')
        assert.equal(input.get('client_reference_id'), user)
        return send({
          id: 'cs_sub',
          mode: 'subscription',
          customer: 'cus_plan',
          status: 'open',
          livemode: false,
          client_reference_id: user,
          url: url.origin + '/checkout-plan',
        })
      }
      const id = 'cs_test_' + sessions.size
      const order = input.get('metadata[order]')
      const piece = input.get('metadata[piece]')
      assert.equal(input.get('client_reference_id'), user)
      assert.equal(input.get('line_items[0][price_data][unit_amount]'), '499')
      assert.match(piece, /^transcription-[a-f0-9]{64}$/)
      assert.equal(input.get('cancel_url'), origin + '/library?upload=canceled')
      assert.equal(input.get('success_url'), origin + '/api/checkout/return?session_id={CHECKOUT_SESSION_ID}')
      assert.equal(req.headers['idempotency-key'], 'piano-' + order)
      const session = {
        id,
        client_reference_id: user,
        mode: 'payment',
        currency: 'usd',
        amount_total: 499,
        status: 'open',
        payment_status: 'unpaid',
        livemode: false,
        metadata: { app: 'mypiano', order, piece, user },
        url: url.origin + '/checkout/' + id,
      }
      sessions.set(id, session)
      return send(session)
    }
    const session = sessions.get(url.pathname.split('/').pop())
    if (!session) {
      res.writeHead(404)
      res.end()
      return
    }
    if (url.pathname.startsWith('/v1/checkout/sessions/')) return send(session)
    if (url.pathname.startsWith('/pay/')) {
      Object.assign(session, {
        status: 'complete',
        payment_status: 'paid',
        payment_intent: 'pi_' + session.id,
      })
      res.writeHead(303, { Location: origin + '/api/checkout/return?session_id=' + session.id })
      return res.end()
    }
    res.setHeader('Content-Type', 'text/html')
    res.end(
      '<a href="/pay/' +
        session.id +
        '">Complete test payment</a><a href="' +
        origin +
        '/library?upload=canceled">Cancel</a>',
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    sessions,
    port: String(server.address().port),
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
