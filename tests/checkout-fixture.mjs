import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { text } from 'node:stream/consumers'

export async function checkoutFixture(user, origin) {
  const sessions = new Map()
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:' + server.address().port)
    const send = (obj) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(obj))
    }
    if (url.pathname === '/v1/checkout/sessions' && req.method === 'POST') {
      const input = new URLSearchParams(await text(req))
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
