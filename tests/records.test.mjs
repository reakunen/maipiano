import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { fixture } from './s3-fixture.mjs'
import { change, records } from '../lib/records.ts'
import { storeScore, loadScore, deleteScore } from '../lib/score-records.ts'

test('paginated transactions preserve concurrent edits and large revisions remain private', async (t) => {
  const mock = await fixture()
  t.after(() => mock.close())
  const owner = 'a'.repeat(64)
  const pk = 'library#' + owner
  await change(pk, (rows) => {
    for (let i = 0; i < 8; i++) rows.set('entry#' + i, { value: i })
  })
  const previous = mock.rows.get(pk + '|entry#7').data
  await Promise.all(
    [1, 2, 3].map(() =>
      change(pk, (rows) => {
        rows.get('entry#0').value++
      }),
    ),
  )
  const result = await records(pk)
  assert.equal(result.size, 8)
  assert.equal(result.get('entry#0').value, 3)
  assert.equal(mock.rows.get(pk + '|entry#7').data, previous)
  const file = 'users/' + owner + '/scores/' + crypto.randomUUID()
  const score = {
    id: crypto.randomUUID(),
    score: { notes: [], testPayload: randomBytes(900000).toString('base64') },
  }
  await storeScore(owner, file, score)
  assert.deepEqual(await loadScore(owner, file), score)
  await assert.rejects(storeScore(owner, file, score), { name: 'TransactionCanceledException' })
  await assert.rejects(loadScore('b'.repeat(64), file), /Invalid score owner/)
  await deleteScore(owner, file)
  assert.equal(await loadScore(owner, file), undefined)
  assert.equal(mock.objects.size, 0)
})
