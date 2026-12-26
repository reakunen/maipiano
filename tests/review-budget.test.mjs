import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './s3-fixture.mjs'
import { maxAudioBytes, sampleRate } from '../lib/notation.ts'
import { reserveReview, reviewBudgetCents, reviewCents } from '../lib/review-budget.ts'
import { readJson, writeJson } from '../lib/storage.ts'

test('account for bounded audio, prompt overhead and the full output allowance', () => {
  assert.equal(reviewCents(sampleRate * 2), 11)
  assert.equal(reviewCents(maxAudioBytes), 242)
})

test('share monthly review reservations across concurrent requests and fail closed', async (t) => {
  const mock = await fixture()
  const prior = process.env.OPENAI_MONTHLY_BUDGET_USD
  t.after(() => {
    mock.close()
    if (prior === undefined) delete process.env.OPENAI_MONTHLY_BUDGET_USD
    else process.env.OPENAI_MONTHLY_BUDGET_USD = prior
  })
  delete process.env.OPENAI_MONTHLY_BUDGET_USD
  assert.equal(reviewBudgetCents(), 9000)
  process.env.OPENAI_MONTHLY_BUDGET_USD = '999'
  assert.equal(reviewBudgetCents(), 10000)
  process.env.OPENAI_MONTHLY_BUDGET_USD = 'invalid'
  assert.equal(await reserveReview(maxAudioBytes), null)
  process.env.OPENAI_MONTHLY_BUDGET_USD = '0'
  assert.equal(await reserveReview(maxAudioBytes), null)
  assert.equal(mock.objects.size, 0)
  process.env.OPENAI_MONTHLY_BUDGET_USD = '4.84'
  const dec = new Date('2026-12-31T23:59:59Z')
  const jan = new Date('2027-01-01T00:00:00Z')
  const results = await Promise.all(Array.from({ length: 5 }, () => reserveReview(maxAudioBytes, dec)))
  const accepted = results.filter(Boolean)
  assert.equal(accepted.length, 2)
  assert.equal(await reserveReview(maxAudioBytes, dec), null)
  assert.ok(await reserveReview(maxAudioBytes, jan))
  await accepted[0]()
  await accepted[0]()
  assert.equal((await readJson('usage/openai/2026-12.json')).value.reservedCents, 242)
  assert.ok(await reserveReview(maxAudioBytes, dec))
  assert.equal(await reserveReview(maxAudioBytes, dec), null)
  await writeJson('usage/openai/2027-02.json', { reservedCents: -1 })
  await assert.rejects(reserveReview(maxAudioBytes, new Date('2027-02-01')), /Invalid review budget/)
})
