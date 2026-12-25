// Only preloaded into the Next test process. Redirect Stripe SDK traffic to
// the test server without adding a mock payment switch to the application.
import https from 'node:https'
import http from 'node:http'
import assert from 'node:assert/strict'
const request = https.request
https.request = function (options, ...args) {
  if (options?.host !== 'api.stripe.com') return request.call(this, options, ...args)
  assert.equal(process.env.STRIPE_SECRET_KEY, 'sk_test_local')
  const port = Number(process.env.CHECKOUT_FIXTURE_PORT)
  assert.ok(port > 0)
  return http.request({ ...options, host: '127.0.0.1', port, agent: false }, ...args)
}
