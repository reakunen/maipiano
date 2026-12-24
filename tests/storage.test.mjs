import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roundtrip } from './s3-roundtrip.mjs'
import { fixture } from './s3-fixture.mjs'
import { localAwsProfile, namespace } from '../lib/storage.ts'

test('local builds use the configured S3 profile only on loopback origins', () => {
  for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3199/']) {
    assert.equal(localAwsProfile(origin, 'maipiano'), 'maipiano')
    assert.equal(localAwsProfile(origin, ''), undefined)
  }
  for (const origin of [undefined, 'https://maipiano.com', 'http://localhost.invalid']) {
    assert.equal(localAwsProfile(origin, 'maipiano'), undefined)
  }
})

test('S3 conditional writes, account boundaries, recording retrieval and cleanup', async (t) => {
  const mock = await fixture()
  t.after(() => mock.close())
  assert.throws(() => namespace('../account'))
  await roundtrip(async (url, body) => {
    const upload = async () =>
      (
        await fetch(url, {
          method: 'PUT',
          headers: { 'content-type': 'audio/mpeg', 'if-none-match': '*' },
          body,
        })
      ).status
    return [await upload(), await upload()]
  })
  assert.equal(mock.objects.size, 0)
})
