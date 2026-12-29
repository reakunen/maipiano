// Local sandbox only. Avoid printing Stripe CLI's signing secret or event bodies.
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
const origin = process.env.STORE_ORIGIN
if (
  !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin) ||
  !process.env.STRIPE_SECRET_KEY?.startsWith('rk_test_')
)
  throw new Error('Expected loopback origin and restricted test key')
const events = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'charge.refunded',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
]
const args = [
  'listen',
  '--project-name',
  'maipiano',
  '--events',
  events.join(','),
  '--forward-to',
  origin + '/api/webhooks/stripe',
]
function cli(args) {
  try {
    return execFileSync('stripe', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
    }).trim()
  } catch {
    throw new Error('Stripe CLI unavailable. Check your sandbox login.')
  }
}
const identity = JSON.parse(cli(['whoami', '--format', 'json', '--project-name', 'maipiano']))
if (identity.mode !== 'test' || identity.account_id !== 'acct_1Uq6LeHHp0e3L3P5')
  throw new Error('Select the maipiano sandbox first')
if (cli([...args, '--print-secret']) !== process.env.STRIPE_WEBHOOK_SECRET)
  throw new Error('CLI signing secret mismatch. Check .env.local.')
const listener = spawn('stripe', args, { stdio: ['ignore', 'pipe', 'pipe'] })
for (const input of [listener.stdout, listener.stderr]) {
  createInterface({ input }).on('line', (line) => {
    if (line.includes('Ready!'))
      console.log('Stripe sandbox forwarding to ' + origin + '/api/webhooks/stripe')
    const name = events.find((event) => line.includes(event))
    const status = line.match(/\[(\d{3})\]/)
    if (name || status) console.log(name || 'Webhook', status?.[1] || 'received')
    if (/failed|error/i.test(line) && !name) console.error('Stripe listener reported a connection error')
  })
}
listener.on('exit', (code) => {
  process.exitCode = code ?? 0
})
