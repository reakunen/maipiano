import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fixture } from './s3-fixture.mjs'
import { purchased } from '../lib/orders.ts'
import Stripe from 'stripe'
import { payments } from '../lib/payments.ts'
import { catalog } from '../lib/catalog.ts'

test('server-priced Stripe checkout is resumable and bound to the purchaser', async (t) => {
  const mock = await fixture()
  t.after(() => mock.close())
  const user = 'a'.repeat(64)
  const origin = 'https://store.example.test'
  let record = null,
    session = null,
    created = 0
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, origin)
    let payload = ''
    for await (const chunk of req) payload += chunk
    res.setHeader('Content-Type', 'application/json')
    const send = (data) => res.end(JSON.stringify(data))
    if (url.pathname === '/v1/checkout/sessions' && req.method === 'POST') {
      created++
      const input = new URLSearchParams(payload)
      assert.equal(input.get('line_items[0][price_data][unit_amount]'), '499')
      assert.equal(input.get('client_reference_id'), user)
      record = { id: input.get('metadata[order]') }
      assert.ok(record.id)
      assert.equal(input.get('payment_intent_data[metadata][user]'), user)
      assert.equal(input.get('payment_intent_data[metadata][order]'), record.id)
      assert.equal(input.get('success_url'), origin + '/api/checkout/return?session_id={CHECKOUT_SESSION_ID}')
      assert.equal(req.headers['idempotency-key'], 'piano-' + record.id)
      session = {
        id: 'cs_test_123',
        mode: 'payment',
        livemode: false,
        client_reference_id: user,
        amount_total: 499,
        currency: 'usd',
        status: 'open',
        payment_status: 'unpaid',
        url: 'https://checkout.stripe.com/test',
        metadata: { app: 'mypiano', piece: catalog[0].id, order: record.id },
      }
      return send(session)
    }
    if (url.pathname === '/v1/checkout/sessions/cs_test_123') return send(session)
    res.writeHead(404)
    send({})
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const port = server.address().port
    process.env.STRIPE_SECRET_KEY = 'sk_test_local'
    const client = new Stripe('sk_test_local', { host: '127.0.0.1', protocol: 'http', port })
    const gateway = payments(origin, client)
    const url = await gateway.checkout(user, catalog[0])
    assert.equal(url, 'https://checkout.stripe.com/test')
    assert.equal(await gateway.checkout(user, catalog[0]), url)
    assert.equal(created, 1)
    Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_abc' })
    await assert.rejects(gateway.confirm(session.id, crypto.randomUUID()), /Account mismatch/)
    assert.equal(await gateway.confirm(session.id, user), catalog[0].id)
    assert.deepEqual(await purchased(user, false), [catalog[0].id])
    assert.deepEqual(await purchased(user, true), [])
    assert.deepEqual(await purchased('b'.repeat(64), false), [])
    assert.equal(await gateway.checkout(user, catalog[0]), '/?purchased=clair-de-lune')
    assert.equal(created, 1)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
