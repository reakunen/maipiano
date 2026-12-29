import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './s3-fixture.mjs'
import {
  planAccess,
  finishPlanScore,
  forgetPlanScore,
  planRecording,
  membership,
  planCheckout,
  reserveRecording,
  syncPlanEvent,
  plansEnabled,
} from '../lib/membership.ts'

test('only a paid monthly invoice grants four recordings, with one review each', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture'
  delete process.env.STRIPE_MONTHLY_PRICE_ID
  assert.equal(plansEnabled(), false)
  process.env.STRIPE_MONTHLY_PRICE_ID = 'price_fixture'
  const owner = '1'.repeat(64),
    other = '2'.repeat(64),
    origin = 'https://example.com'
  const price = {
    id: 'price_fixture',
    livemode: false,
    active: true,
    unit_amount: 499,
    currency: 'usd',
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  }
  const now = Math.floor(Date.now() / 1000)
  const item = { price, quantity: 1, current_period_start: now - 10, current_period_end: now + 2592000 }
  const sub = {
    id: 'sub1',
    status: 'active',
    customer: 'cus_fixture',
    livemode: false,
    items: { data: [item] },
    latest_invoice: { status: 'open', currency: 'usd', amount_paid: 0 },
  }
  let current = [],
    creates = 0,
    session
  const stripe = {
    prices: { retrieve: async () => price },
    subscriptions: { list: async () => ({ data: current }) },
    customers: { create: async () => ({ id: sub.customer }) },
    checkout: {
      sessions: {
        create: async (input) => {
          creates++
          assert.equal(input.line_items[0].price, price.id)
          return (session = { ...input, id: 'cs_1', status: 'open', livemode: false, url: 'checkout' })
        },
        retrieve: async (id) => {
          assert.equal(id, session.id)
          return session
        },
      },
    },
    billingPortal: {
      sessions: {
        create: async ({ customer }) => {
          assert.equal(customer, sub.customer)
          return { url: 'portal' }
        },
      },
    },
  }
  const checkout = () => planCheckout(stripe, owner, origin, false)
  const reserve = (piece) => reserveRecording(stripe, owner, piece)
  const usage = async () => (await membership(stripe, owner)).remaining
  await assert.rejects(checkout, /price/)
  price.unit_amount = 1499
  assert.equal(await checkout(), 'checkout')
  assert.equal(await checkout(), 'checkout')
  assert.equal(creates, 1)
  current = [sub]
  assert.equal(await checkout(), 'portal')
  assert.equal(await reserve('song'), undefined)
  sub.latest_invoice.status = 'paid'
  sub.latest_invoice.amount_paid = 499
  assert.equal(await usage(), 0)
  sub.latest_invoice.amount_paid = 1499
  assert.equal(await usage(), 4)
  const [a, b] = await Promise.all([reserve('song'), reserve('song')])
  assert.equal(a.id, b.id)
  assert.equal(await usage(), 3)
  assert.equal(await planAccess(other, a.id, 'model'), false)
  assert.equal(await planAccess(owner, a.id, 'model'), true)
  assert.equal(await planAccess(owner, a.id, 'prepare'), false)
  assert.equal(await planAccess(owner, a.id, 'save'), true)
  await finishPlanScore(owner, a.id)
  assert.equal(await planAccess(owner, a.id, 'model'), false)
  assert.equal(await planAccess(owner, a.id, 'prepare'), true)
  const reviews = await Promise.all(['job1', 'job2'].map((job) => planAccess(owner, a.id, 'submit', job)))
  assert.equal(reviews.filter(Boolean).length, 1)
  const burst = await Promise.all(Array.from({ length: 6 }, (_, i) => reserve('piece' + i)))
  assert.equal(burst.filter(Boolean).length, 3)
  const event = { type: 'invoice.paid', livemode: false, data: { object: { customer: sub.customer } } }
  await syncPlanEvent(stripe, event)
  await syncPlanEvent(stripe, event)
  assert.equal(await usage(), 0)
  assert.equal((await planRecording(owner, 'song')).id, a.id)
  await forgetPlanScore(owner, a.id)
  assert.equal(await usage(), 0)
  assert.equal(await planRecording(owner, 'song'), undefined)
  assert.equal(await planAccess(owner, a.id, 'save'), false)
  process.env.STRIPE_SECRET_KEY = 'sk_live_fixture'
  assert.equal(await usage(), 0)
  assert.equal(await planRecording(owner, burst.find(Boolean).piece), undefined)
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture'
  item.current_period_start = now
  sub.status = 'past_due'
  assert.equal(await reserve('song'), undefined)
  sub.status = 'active'
  sub.cancel_at_period_end = true
  assert.equal(await usage(), 4)
  assert.equal((await membership(stripe, owner)).canceling, true)
  const reservation = await reserve('song')
  assert.notEqual(reservation.id, a.id)
  assert.equal(await usage(), 3)
  const clock = t.mock.method(Date, 'now', () => (now + 1900) * 1000)
  assert.equal(await planAccess(owner, reservation.id, 'model'), false)
  assert.equal(await usage(), 4)
  clock.mock.restore()
  sub.status = 'canceled'
  assert.equal(await reserve('another'), undefined)
  assert.equal((await membership(stripe, owner)).subscribed, false)
})
