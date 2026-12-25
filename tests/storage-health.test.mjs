import assert from 'node:assert/strict'
import { test } from 'node:test'
import { storageReachable } from '../lib/storage.ts'
import { fixture } from './s3-fixture.mjs'

test('readiness fails closed on denied bucket access and coalesces simultaneous probes', async (t) => {
  const requests = []
  const mock = await fixture({
    rejectRequest(method, path) {
      requests.push([method, path])
      return true
    },
  })
  t.after(() => mock.close())
  assert.deepEqual(await Promise.all([storageReachable(), storageReachable()]), [false, false])
  assert.equal(requests.length, 1)
  assert.equal(requests[0][0], 'HEAD')
  assert.match(requests[0][1], /^\/fixture-bucket\/?$/)
})
